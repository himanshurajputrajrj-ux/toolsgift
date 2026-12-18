"use client";

import ShareFileResult from "./ShareFileResult";
import { ChangeEvent, DragEvent, useRef, useState } from "react";
import { loadPdfWorkerSrc } from "@/app/lib/pdfWorker";
import { getTesseractWorkerOptions } from "@/app/lib/tesseractAssets";
import { getToolText } from "@/app/i18n/translations";
import { useLanguage } from "@/app/providers/LanguageProvider";

const MAX_FILE_SIZE = 4 * 1024 * 1024;

type PDFTextItem = {
  str?: string;
};

type OCRPageData = {
  page: number;
  width: number;
  height: number;
  lines: {
    text: string;
    bbox: [number, number, number, number];
    words: { text: string; bbox: [number, number, number, number] }[];
  }[];
};

type OCRWord = {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
};

type OCRLine = {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  words: OCRWord[];
};

type OCRBlock = {
  paragraphs: { lines: OCRLine[] }[];
};

function mapOCRBoxToPage(
  box: OCRLine["bbox"],
  rotation: number,
  width: number,
  height: number
): [number, number, number, number] {
  let { x0, y0, x1, y1 } = box;
  x0 /= width;
  x1 /= width;
  y0 /= height;
  y1 /= height;
  if (rotation === 90) [x0, y0, x1, y1] = [1 - y1, x0, 1 - y0, x1];
  else if (rotation === 180) [x0, y0, x1, y1] = [1 - x1, 1 - y1, 1 - x0, 1 - y0];
  else if (rotation === 270) [x0, y0, x1, y1] = [y0, 1 - x1, y1, 1 - x0];
  return [Math.max(0, x0), Math.max(0, y0), Math.min(1, x1), Math.min(1, y1)];
}

async function recognizeScannedPages(
  file: File,
  pageNumbers: number[],
  onPage: (index: number) => void
): Promise<OCRPageData[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = await loadPdfWorkerSrc();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
  });
  const pdf = await loadingTask.promise;
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker(
    "eng",
    undefined,
    getTesseractWorkerOptions()
  );

  try {
    const results: OCRPageData[] = [];
    const maxPixels = 3_000_000;

    for (let index = 0; index < pageNumbers.length; index++) {
      const pageNumber = pageNumbers[index];
      const page = await pdf.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(
        1.5,
        Math.sqrt(maxPixels / (baseViewport.width * baseViewport.height))
      );
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Canvas is not supported for OCR.");

      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;

      const rotation = ((page.rotate % 360) + 360) % 360;
      const ocrCanvas = document.createElement("canvas");
      const ocrContext = ocrCanvas.getContext("2d", { willReadFrequently: true });
      if (!ocrContext) throw new Error("Canvas is not supported for OCR.");
      const swapsAxes = rotation === 90 || rotation === 270;
      ocrCanvas.width = swapsAxes ? canvas.height : canvas.width;
      ocrCanvas.height = swapsAxes ? canvas.width : canvas.height;
      ocrContext.translate(ocrCanvas.width / 2, ocrCanvas.height / 2);
      ocrContext.rotate((-rotation * Math.PI) / 180);
      ocrContext.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);

      const recognition = await worker.recognize(ocrCanvas, {}, {
        text: true,
        blocks: true,
      });
      const blocks = (recognition.data.blocks ?? []) as OCRBlock[];
      const lines = blocks
        .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
        .map((line) => {
          const text = line.words.map((word) => word.text).join(" ").trim();
          const bbox = mapOCRBoxToPage(line.bbox, rotation, ocrCanvas.width, ocrCanvas.height);
          const words = line.words.map((word) => ({
            text: word.text,
            bbox: mapOCRBoxToPage(word.bbox, rotation, ocrCanvas.width, ocrCanvas.height),
          }));
          return {
            text,
            bbox,
            words,
          };
        })
        .filter((line) => line.text && line.bbox[2] > line.bbox[0] && line.bbox[3] > line.bbox[1]);

      canvas.width = 0;
      canvas.height = 0;
      ocrCanvas.width = 0;
      ocrCanvas.height = 0;
      if (!lines.length) {
        throw new Error(`OCR could not read text on page ${pageNumber}.`);
      }
      results.push({
        page: pageNumber,
        width: viewport.width,
        height: viewport.height,
        lines,
      });
      onPage(index + 1);
    }

    return results;
  } finally {
    await worker.terminate();
    await loadingTask.destroy();
  }
}

export default function PDFToWord() {
  const inputRef = useRef<HTMLInputElement>(null);
  const { locale, t } = useLanguage();
  const toolText = getToolText(locale, "pdf-to-word");

  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [previewText, setPreviewText] = useState("");

  const [processing, setProcessing] = useState(false);
  const [conversionStatus, setConversionStatus] = useState("");
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [resultUrl, setResultUrl] = useState("");

  const [error, setError] = useState("");

  const clearResult = () => {
    if (resultUrl) {
      URL.revokeObjectURL(resultUrl);
    }

    setResultUrl("");
    setResultBlob(null);
  };

  const reset = () => {
    clearResult();

    setFile(null);
    setPageCount(0);
    setPreviewText("");
    setError("");

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  const loadPDF = async (selectedFile: File) => {
    setError("");

    if (selectedFile.type !== "application/pdf") {
      setError(t.messages.invalidFile);
      return;
    }

    if (selectedFile.size > MAX_FILE_SIZE) {
      setError(t.messages.fileTooLarge);
      return;
    }

    clearResult();
    setFile(selectedFile);
    setPageCount(0);
    setPreviewText("");

    try {
      const pdfjs = await import("pdfjs-dist");

      pdfjs.GlobalWorkerOptions.workerSrc = await loadPdfWorkerSrc();

      const arrayBuffer = await selectedFile.arrayBuffer();

      const pdf = await pdfjs.getDocument({
        data: arrayBuffer,
      }).promise;

      setPageCount(pdf.numPages);

      let combinedText = "";

      const previewPages = Math.min(pdf.numPages, 3);

      for (let pageNumber = 1; pageNumber <= previewPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const textContent = await page.getTextContent();

        const strings = textContent.items
          .map((item) => {
            const textItem = item as PDFTextItem;
            return textItem.str || "";
          })
          .filter(Boolean);

        combinedText += strings.join(" ");
        combinedText += "\n\n";
      }

      setPreviewText(combinedText.trim());
    } catch (err) {
      console.error(err);
      setFile(null);
      setError(t.messages.somethingWentWrong);
    }
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0];

    if (selectedFile) {
      loadPDF(selectedFile);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();

    const droppedFile = event.dataTransfer.files?.[0];

    if (droppedFile) {
      loadPDF(droppedFile);
    }
  };

  const convertToWord = async () => {
    if (!file) return;
    setProcessing(true);
    setConversionStatus("");
    setError("");
    clearResult();
    try {
      const sendForConversion = async (ocrPages?: OCRPageData[]) => {
        const formData = new FormData();
        formData.append("file", file);
        if (ocrPages) {
          const ocrJson = JSON.stringify(ocrPages);
          if (new Blob([ocrJson]).size > 2 * 1024 * 1024 || file.size + new Blob([ocrJson]).size + 8192 > 4_500_000) {
            throw new Error(
              "This PDF and its OCR data exceed the 4.5 MB upload limit. Reduce the PDF size and try again."
            );
          }
          formData.append("ocrPages", ocrJson);
        }
        return fetch("/api/pdf-to-word-convert", {
          method: "POST",
          body: formData,
        });
      };

      let response = await sendForConversion();
      if (response.status === 422) {
        const details = await response.json().catch(() => null);
        if (details?.code !== "OCR_REQUIRED" || !Array.isArray(details.pages)) {
          throw new Error(details?.error || t.messages.processingFailed);
        }

        const scannedPages = details.pages.filter(
          (page: unknown): page is number =>
            Number.isInteger(page) && (page as number) > 0
        );
        if (!scannedPages.length) throw new Error(t.messages.processingFailed);

        setConversionStatus(`Recognizing scanned pages: 0/${scannedPages.length}`);
        const ocrPages = await recognizeScannedPages(file, scannedPages, (done) => {
          setConversionStatus(`Recognizing scanned pages: ${done}/${scannedPages.length}`);
        });
        setConversionStatus("Creating editable Word document...");
        response = await sendForConversion(ocrPages);
      }
      if (!response.ok) {
        const details = await response.text().catch(() => "");
        throw new Error(`${response.status}: ${details || t.messages.processingFailed}`);
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error(t.messages.processingFailed);
      setResultBlob(blob);
      setResultUrl(URL.createObjectURL(blob));
    } catch (err) {
      console.error(err);
      setError(
        err instanceof Error ? err.message : t.messages.processingFailed
      );
    } finally {
      setProcessing(false);
      setConversionStatus("");
    }
  };
  const downloadWord = () => {
    if (!resultBlob) return;
    const downloadUrl = URL.createObjectURL(resultBlob);
    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = `${file?.name.replace(/\.pdf$/i, "") || "document"}.docx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="mb-8 text-center">
        <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-blue-600">
          PDF Tools
        </p>

        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          {toolText.title}
        </h1>

        <p className="mx-auto mt-3 max-w-2xl text-slate-600">
          {toolText.description}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* LEFT */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            {t.common.upload} PDF
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            Select a PDF file and convert its text into Word.
          </p>

          <div
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            className="mt-6 cursor-pointer rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-8 text-center transition hover:border-blue-400 hover:bg-blue-50"
          >
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={handleInputChange}
              className="hidden"
            />

            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-100 text-2xl">
              Ã°Å¸â€œâ€ž
            </div>

            <h3 className="mt-4 font-semibold text-slate-900">
              {file ? "PDF Selected" : t.common.upload}
            </h3>

            <p className="mt-2 text-sm text-slate-500">
              {t.common.dragDrop}
            </p>

            <p className="mt-2 text-xs text-slate-400">
            Maximum PDF size: 4 MB. File and OCR data together must stay under 4.5 MB.
            </p>
          </div>

          {file && (
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">
                    {file.name}
                  </p>

                  <p className="mt-1 text-sm text-slate-500">
                    {formatSize(file.size)}
                    {pageCount > 0 && ` â€¢ ${pageCount} pages`}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    reset();
                  }}
                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  {t.common.remove}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={convertToWord}
            disabled={!file || processing}
            className="mt-6 w-full rounded-xl bg-blue-600 px-5 py-3.5 font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {processing ? conversionStatus || t.common.processing : "Convert to Word"}
          </button>
        </div>

        {/* RIGHT */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            PDF Preview
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            A preview of the extracted PDF text will appear here.
          </p>

          <div className="mt-6 min-h-[280px] rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-5">
            {!file ? (
              <div className="flex min-h-[240px] items-center justify-center text-center">
                <div>
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 text-3xl">
                    Ã°Å¸â€œÂ
                  </div>

                  <p className="mt-4 font-medium text-slate-600">
                    No PDF selected
                  </p>

                  <p className="mt-1 text-sm text-slate-400">
                    Upload a PDF to preview its text.
                  </p>
                </div>
              </div>
            ) : (
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-700">
                    Extracted Text Preview
                  </span>

                  {pageCount > 3 && (
                    <span className="text-xs text-slate-400">
                      First 3 pages
                    </span>
                  )}
                </div>

                <div className="max-h-[300px] overflow-auto rounded-xl bg-white p-4 text-sm leading-6 text-slate-700 shadow-sm">
                  {previewText || "No selectable text found."}
                </div>
              </div>
            )}
          </div>

          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-sm text-slate-600">
              <span className="font-semibold text-slate-900">
                Important:
              </span>{" "}
              Selectable text is converted directly. Scanned pages use local
              English OCR in your browser; proofread OCR text after conversion.
            </p>
          </div>

          <button
            type="button"
            onClick={downloadWord}
            disabled={!resultUrl || !resultBlob}
            className="mt-5 w-full rounded-xl border border-blue-200 bg-blue-50 px-5 py-3.5 font-semibold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
          >
            {t.common.download} Word Document
          </button>
          {resultBlob && (
            <ShareFileResult
              tool="pdf-to-word"
              resultTitle="PDF to Word Result"
              file={resultBlob}
              filename="converted.docx"
            />
          )}

        </div>
      </div>
    </section>
  );
}

