"use client";

import RelatedTools from "./RelatedTools";
import { useEffect, useRef, useState } from "react";
import ShareResult from "./ShareResult";
import { getToolText } from "@/app/i18n/translations";
import { useLanguage } from "@/app/providers/LanguageProvider";

export default function ImageRotator() {
  const inputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef("");
  const downloadUrlRef = useRef("");
  const { locale, t } = useLanguage();
  const toolText = getToolText(locale, "rotator");

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [angle, setAngle] = useState(90);
  const [isRotating, setIsRotating] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [message, setMessage] = useState("");

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    },
    []
  );

  const handleFile = (selectedFile: File | null) => {
    if (!selectedFile || !selectedFile.type.startsWith("image/")) {
      setMessage(t.messages.invalidFile);
      return;
    }

    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    downloadUrlRef.current = "";
    setFile(selectedFile);
    const previewUrl = URL.createObjectURL(selectedFile);
    previewUrlRef.current = previewUrl;
    setPreview(previewUrl);
    setDownloadUrl("");
    setMessage("");
  };

  const rotateImage = () => {
    if (!file) return;

    setIsRotating(true);
    setMessage("");

    const image = new Image();
    if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    downloadUrlRef.current = "";
    setDownloadUrl("");

    image.onload = () => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");

      if (!ctx) {
        setIsRotating(false);
        setMessage(t.messages.processingFailed);
        return;
      }

      const normalizedAngle = ((angle % 360) + 360) % 360;

      if (normalizedAngle === 90 || normalizedAngle === 270) {
        canvas.width = image.naturalHeight;
        canvas.height = image.naturalWidth;
      } else {
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
      }

      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((normalizedAngle * Math.PI) / 180);

      ctx.drawImage(
        image,
        -image.naturalWidth / 2,
        -image.naturalHeight / 2
      );

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            setIsRotating(false);
            setMessage(t.messages.processingFailed);
            return;
          }

          const url = URL.createObjectURL(blob);

          downloadUrlRef.current = url;
          setDownloadUrl(url);
          setMessage("Image rotated successfully!");
          setIsRotating(false);
        },
        "image/jpeg",
        0.92
      );
    };

    image.onerror = () => {
      setIsRotating(false);
      setMessage(t.messages.somethingWentWrong);
    };

    image.src = preview;
  };

  const reset = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    previewUrlRef.current = "";
    downloadUrlRef.current = "";

    setFile(null);
    setPreview("");
    setDownloadUrl("");
    setMessage("");
    setAngle(90);

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  return (
    <>
      <div className="w-full max-w-4xl mx-auto">
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">

        {!file ? (
          <div
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const droppedFile = event.dataTransfer.files?.[0];
              if (droppedFile) {
                handleFile(droppedFile);
              }
            }}
            className="border-2 border-dashed border-gray-300 rounded-2xl p-10 text-center cursor-pointer hover:border-black transition"
          >
            <div className="text-5xl mb-4">🔄</div>

            <h2 className="text-xl font-semibold text-gray-900">
              {t.common.upload}
            </h2>

            <p className="text-gray-500 mt-2">
              {toolText.description}
            </p>

            <button
              type="button"
              className="mt-6 px-6 py-3 rounded-xl bg-black text-white font-medium hover:bg-gray-800 transition"
            >
              Choose Image
            </button>

            <p className="text-xs text-gray-400 mt-4">
              JPG, PNG, WebP and other common image formats
            </p>

            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0] || null)}
            />
          </div>
        ) : (
          <>
            <div className="grid md:grid-cols-2 gap-6">

              <div className="rounded-2xl bg-gray-50 border border-gray-200 p-4">
                <p className="text-sm font-medium text-gray-700 mb-3">
                  Preview
                </p>

                <img
                  src={preview}
                  alt="Preview"
                  className="w-full h-64 object-contain rounded-xl bg-white"
                />
              </div>

              <div className="flex flex-col justify-center">

                <p className="text-sm text-gray-500 mb-2">
                  File
                </p>

                <p className="font-medium text-gray-900 truncate">
                  {file.name}
                </p>

                <div className="mt-6">
                  <label className="text-sm font-medium text-gray-900">
                    Rotation
                  </label>

                  <div className="grid grid-cols-2 gap-3 mt-3">

                    <button
                      type="button"
                      onClick={() => setAngle(90)}
                      className={`px-4 py-3 rounded-xl border font-medium transition ${
                        angle === 90
                          ? "bg-black text-white border-black"
                          : "border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      90°
                    </button>

                    <button
                      type="button"
                      onClick={() => setAngle(180)}
                      className={`px-4 py-3 rounded-xl border font-medium transition ${
                        angle === 180
                          ? "bg-black text-white border-black"
                          : "border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      180°
                    </button>

                    <button
                      type="button"
                      onClick={() => setAngle(270)}
                      className={`px-4 py-3 rounded-xl border font-medium transition ${
                        angle === 270
                          ? "bg-black text-white border-black"
                          : "border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      270°
                    </button>

                    <button
                      type="button"
                      onClick={() => setAngle(360)}
                      className={`px-4 py-3 rounded-xl border font-medium transition ${
                        angle === 360
                          ? "bg-black text-white border-black"
                          : "border-gray-200 hover:bg-gray-50"
                      }`}
                    >
                      360°
                    </button>

                  </div>
                </div>

                <button
                  type="button"
                  onClick={rotateImage}
                  disabled={isRotating}
                  className="w-full mt-6 px-6 py-3 rounded-xl bg-black text-white font-semibold hover:bg-gray-800 disabled:opacity-50 transition"
                >
                  {isRotating ? "Rotating..." : `Rotate ${angle}°`}
                </button>

                <button
                  type="button"
                  onClick={reset}
                  className="w-full mt-3 px-6 py-3 rounded-xl border border-gray-200 text-gray-700 font-medium hover:bg-gray-50 transition"
                >
                  Choose Another Image
                </button>

              </div>
            </div>

            {downloadUrl && (
              <>
                <a href={downloadUrl} download="ToolsGift-rotated-image.jpg" className="block w-full mt-6 text-center px-6 py-3 rounded-xl bg-green-600 text-white font-semibold hover:bg-green-700 transition">{t.common.download} Rotated Image</a>
                <ShareResult key={downloadUrl} tool="rotator" resultTitle="Rotated Image" imageUrl={downloadUrl} filename="ToolsGift-rotated-image.jpg" />
              </>
            )}
          </>
        )}

        {message && (
          <div className="mt-5 rounded-xl bg-gray-100 px-4 py-3 text-sm text-gray-700">
            {message}
          </div>
        )}

      </div>
      </div>
      <RelatedTools
        tools={[
          { name: "Image Cropper", href: "/tools/cropper" },
          { name: "Image Resizer", href: "/tools/resizer" },
          { name: "Image Compressor", href: "/tools/compressor" },
          { name: "Image Converter", href: "/tools/converter" },
        ]}
      />
      <div className="w-full max-w-4xl mx-auto">
      <section className="mx-auto mt-10 max-w-4xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <h2 className="text-2xl font-bold text-slate-900">What is an Image Rotator?</h2>
        <p className="mt-3 leading-7 text-slate-600">
          An image rotator is an online tool that changes the orientation of an image by rotating it to a selected angle. ToolsGift Image Rotator lets you rotate images by common angles such as 90°, 180°, 270° and 360° quickly and easily.
        </p>
        <h2 className="mt-7 text-2xl font-bold text-slate-900">How to Rotate an Image</h2>
        <p className="mt-3 leading-7 text-slate-600">
          Upload an image, select the rotation angle you need, and click the rotate button. The rotated image is generated in your browser and can then be downloaded to your device.
        </p>
        <h2 className="mt-7 text-2xl font-bold text-slate-900">Rotate JPG, PNG and WebP Images</h2>
        <p className="mt-3 leading-7 text-slate-600">
          Rotate common image formats for websites, documents, social media and everyday image editing. Choose the required angle and create a correctly oriented image without installing additional software.
        </p>
        <h2 className="mt-7 text-2xl font-bold text-slate-900">Image Rotation in Your Browser</h2>
        <p className="mt-3 leading-7 text-slate-600">
          ToolsGift processes image rotation directly in your web browser using standard image and canvas features. The image is rotated locally in the browser rather than being uploaded to a server by this tool.
        </p>
      </section>
      </div>
    </>
  );
}



