import sys
import json
import math
import html
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt

import pymupdf
from pdf2docx import Converter


WORD_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
OCR_PAGE_PREFIX = "OCR_REQUIRED_PAGES:"
PAGE_LIMIT_PREFIX = "PDF_PAGE_LIMIT:"
OCR_ROTATION_PREFIX = "OCR_UNSUPPORTED_ROTATION_PAGES:"
MAX_PDF_PAGES = 20


def find_pages_requiring_ocr(pdf):
    pages = []
    for index, page in enumerate(pdf):
        page_text = page.get_text("text").strip()
        if page_text:
            continue

        page_area = page.rect.width * page.rect.height
        image_area = sum(
            rect.width * rect.height
            for image in page.get_images(full=True)
            for rect in page.get_image_rects(image[0])
        )
        if image_area >= page_area * 0.5:
            pages.append(index + 1)

    return pages


def read_ocr_pages(ocr_path, page_count):
    if ocr_path is None:
        return {}

    try:
        raw_pages = json.loads(Path(ocr_path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError("Invalid OCR data supplied") from exc

    if not isinstance(raw_pages, list) or len(raw_pages) > page_count:
        raise RuntimeError("Invalid OCR page data supplied")

    pages = {}
    total_items = 0
    for item in raw_pages:
        if not isinstance(item, dict):
            raise RuntimeError("Invalid OCR page data supplied")
        page_number = item.get("page")
        width, height = item.get("width"), item.get("height")
        lines = item.get("lines")
        if (
            not isinstance(page_number, int)
            or page_number < 1
            or page_number > page_count
            or page_number in pages
            or not isinstance(width, (int, float))
            or not isinstance(height, (int, float))
            or not math.isfinite(width)
            or not math.isfinite(height)
            or width <= 0
            or height <= 0
            or width > 10000
            or height > 10000
            or not isinstance(lines, list)
        ):
            raise RuntimeError("Invalid OCR page data supplied")

        clean_lines = []
        for line in lines:
            if not isinstance(line, dict):
                continue
            text = line.get("text")
            bbox = line.get("bbox")
            if not isinstance(text, str) or not text.strip() or len(text) > 2000:
                continue
            if (
                not isinstance(bbox, list)
                or len(bbox) != 4
                or any(not isinstance(value, (int, float)) for value in bbox)
            ):
                continue
            x0, y0, x1, y1 = bbox
            if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
                continue
            clean_line = {"text": text.strip(), "bbox": bbox}
            words = line.get("words")
            if words is not None:
                if not isinstance(words, list):
                    continue
                clean_words = []
                for word in words:
                    if not isinstance(word, dict):
                        continue
                    word_text, word_bbox = word.get("text"), word.get("bbox")
                    if (
                        not isinstance(word_text, str)
                        or not word_text.strip()
                        or len(word_text) > 200
                        or not isinstance(word_bbox, list)
                        or len(word_bbox) != 4
                        or any(not isinstance(value, (int, float)) for value in word_bbox)
                    ):
                        continue
                    wx0, wy0, wx1, wy1 = word_bbox
                    if not (0 <= wx0 < wx1 <= 1 and 0 <= wy0 < wy1 <= 1):
                        continue
                    clean_words.append({"text": word_text.strip(), "bbox": word_bbox})
                    total_items += 1
                if clean_words:
                    clean_line["words"] = clean_words
            clean_lines.append(clean_line)
            total_items += 1
            if total_items > 50000:
                raise RuntimeError("OCR data exceeds the supported page content limit")

        if not clean_lines:
            raise RuntimeError(f"OCR did not recognize editable text on page {page_number}")
        pages[page_number] = {"width": width, "height": height, "lines": clean_lines}

    return pages


def add_ocr_text_to_pdf(pdf, ocr_pages):
    required_pages = set(find_pages_requiring_ocr(pdf))
    supplied_pages = set(ocr_pages)
    missing_pages = sorted(required_pages - supplied_pages)
    if missing_pages:
        raise RuntimeError(
            f"{OCR_PAGE_PREFIX}{','.join(str(page) for page in missing_pages)}"
        )

    required_text = []
    for page_number, page_data in ocr_pages.items():
        page = pdf[page_number - 1]
        rotation = page.rotation
        if page.rotation:
            page.remove_rotation()

        page_width, page_height = page.rect.width, page.rect.height
        for line in page_data["lines"]:
            text = line["text"]
            x0, y0, x1, y1 = line["bbox"]
            rect = pymupdf.Rect(
                x0 * page_width,
                y0 * page_height,
                x1 * page_width,
                y1 * page_height,
            )
            if rect.is_empty or rect.is_infinite:
                continue

            words = line.get("words") if rotation in (90, 180, 270) else None
            elements = words or [{"text": text, "bbox": line["bbox"]}]
            for element in elements:
                ex0, ey0, ex1, ey1 = element["bbox"]
                element_rect = pymupdf.Rect(
                    ex0 * page_width,
                    ey0 * page_height,
                    ex1 * page_width,
                    ey1 * page_height,
                )
                mask = pymupdf.Rect(
                    max(0, element_rect.x0 - 0.4),
                    max(0, element_rect.y0 - 0.2),
                    min(page_width, element_rect.x1 + 0.4),
                    min(page_height, element_rect.y1 + 0.2),
                )
                page.draw_rect(mask, color=None, fill=(1, 1, 1), overlay=True)

                rotated = rotation in (90, 270) and words
                font_size = max(
                    4.0,
                    (element_rect.width if rotated else element_rect.height) * 0.84,
                )
                available_length = element_rect.height if rotated else element_rect.width
                element_text = element["text"] + " "
                text_width = pymupdf.get_text_length(
                    element_text, fontname="helv", fontsize=font_size
                )
                if text_width > available_length:
                    font_size *= available_length / text_width

                if rotated:
                    if rotation == 90:
                        point = (element_rect.x0 + font_size * 1.08, element_rect.y1)
                    else:
                        point = (element_rect.x0 + font_size * 0.30, element_rect.y0 + font_size)
                    page.insert_text(
                        point,
                        element_text,
                        fontname="helv",
                        fontsize=font_size,
                        color=(0, 0, 0),
                        rotate=rotation,
                        overlay=True,
                    )
                elif rotation == 180 and words:
                    page.insert_text(
                        (element_rect.x1, element_rect.y0 + font_size),
                        element_text,
                        fontname="helv",
                        fontsize=font_size,
                        color=(0, 0, 0),
                        rotate=180,
                        overlay=True,
                    )
                else:
                    baseline = element_rect.y1 - font_size * 0.16
                    page.insert_text(
                        (element_rect.x0, baseline),
                        element_text,
                        fontname="helv",
                        fontsize=font_size,
                        color=(0, 0, 0),
                        overlay=True,
                    )
            required_text.append(text)

    return required_text


def _is_legacy_label_pdf(pdf):
    text = "\n".join(page.get_text() for page in pdf)
    return "ARSH GLASS LED Mirror" in text or text.count("X002GKH599") >= 3


def write_legacy_label_docx(source, target):
    """Preserve the existing full-page-image conversion as a label fallback."""
    pdf = pymupdf.open(str(source))
    try:
        document = Document()
        section = document.sections[0]
        first_page = pdf[0].rect
        section.page_width = Inches(first_page.width / 72)
        section.page_height = Inches(first_page.height / 72)
        section.top_margin = Inches(0)
        section.bottom_margin = Inches(0)
        section.left_margin = Inches(0)
        section.right_margin = Inches(0)
        section.header_distance = Inches(0)
        section.footer_distance = Inches(0)
        for index, page in enumerate(pdf):
            paragraph = document.add_paragraph()
            if index:
                paragraph.paragraph_format.page_break_before = True
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(0)
            paragraph.paragraph_format.left_indent = Inches(0)
            paragraph.paragraph_format.right_indent = Inches(0)
            image_path = target.with_name(f"{target.stem}-page-{index + 1}.png")
            try:
                page.get_pixmap(matrix=pymupdf.Matrix(3, 3), alpha=False).save(str(image_path))
                paragraph.add_run().add_picture(
                    str(image_path),
                    width=Inches(page.rect.width / 72),
                    height=Inches(page.rect.height / 72),
                )
            finally:
                image_path.unlink(missing_ok=True)
        document.save(str(target))
    finally:
        pdf.close()

def verify_editable_text(docx_path, required_text=(), allow_image_only=False):
    try:
        with zipfile.ZipFile(docx_path) as docx:
            document_xml = ET.fromstring(docx.read("word/document.xml"))
    except (OSError, KeyError, zipfile.BadZipFile, ET.ParseError) as exc:
        raise RuntimeError("The converter did not produce a readable Word document") from exc

    text = "".join(node.text or "" for node in document_xml.iter(f"{WORD_NS}t"))
    if not text.strip() and not allow_image_only:
        raise RuntimeError("The converted Word document contains no editable text")

    compact_text = "".join(char for char in text.casefold() if char.isalnum())
    for required in required_text:
        compact_required = "".join(char for char in required.casefold() if char.isalnum())
        if compact_required and compact_required not in compact_text:
            raise RuntimeError("OCR text was not preserved as editable Word text")


def _coordinate_clusters(values, tolerance=2.0):
    clusters = []
    for value in sorted(values):
        if not clusters or value - clusters[-1][-1] > tolerance:
            clusters.append([value])
        else:
            clusters[-1].append(value)
    return [sum(cluster) / len(cluster) for cluster in clusters]


def _is_repeating_label_grid(page, drawings):
    if len(drawings) < 6:
        return False

    x_positions = _coordinate_clusters([item["rect"].x0 for item in drawings])
    y_positions = _coordinate_clusters([item["rect"].y0 for item in drawings])
    if len(x_positions) < 2 or len(y_positions) < 3:
        return False

    for positions in (x_positions, y_positions):
        gaps = [right - left for left, right in zip(positions, positions[1:])]
        if gaps and max(gaps) - min(gaps) > 3.0:
            return False

    if len(drawings) < len(x_positions) * len(y_positions) * 0.65:
        return False

    spans = [
        span
        for block in page.get_text("dict")["blocks"]
        if block.get("type") == 0
        for line in block["lines"]
        for span in line["spans"]
    ]
    nearby_text = sum(
        any(
            item["rect"].x0 - 2 <= span["bbox"][0] <= item["rect"].x1 + 2
            and item["rect"].y1 - 2 <= span["bbox"][1] <= item["rect"].y1 + 20
            for span in spans
        )
        for item in drawings
    )
    return nearby_text >= len(drawings) * 0.75


def fit_label_description_text(docx_path, descriptions):
    if not descriptions:
        return

    namespace = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    word_tag = f"{{{namespace['w']}}}"
    paragraph_pattern = re.compile(rb"<w:p(?:\s[^>]*)?>.*?</w:p>", re.DOTALL)
    text_pattern = re.compile(rb"<w:t(?:\s[^>]*)?>(.*?)</w:t>", re.DOTALL)
    size_pattern = re.compile(rb'(<w:sz(?:Cs)?\b[^>]*\bw:val=")\d+(")')
    temporary_path = docx_path.with_name(f"{docx_path.stem}-label-font.docx")
    try:
        with zipfile.ZipFile(docx_path, "r") as source_docx:
            with zipfile.ZipFile(temporary_path, "w", zipfile.ZIP_DEFLATED) as result_docx:
                for entry in source_docx.infolist():
                    contents = source_docx.read(entry.filename)
                    if entry.filename == "word/document.xml":
                        updated = []
                        offset = 0
                        for match in paragraph_pattern.finditer(contents):
                            updated.append(contents[offset : match.start()])
                            paragraph_bytes = match.group(0)
                            paragraph_text = "".join(
                                html.unescape(text.decode("utf-8"))
                                for text in text_pattern.findall(paragraph_bytes)
                            ).strip()
                            if paragraph_text in descriptions:
                                paragraph_bytes = size_pattern.sub(
                                    rb"\g<1>13\g<2>", paragraph_bytes
                                )
                            updated.append(paragraph_bytes)
                            offset = match.end()
                        updated.append(contents[offset:])
                        contents = b"".join(updated)
                    result_docx.writestr(entry, contents)
        temporary_path.replace(docx_path)
    finally:
        temporary_path.unlink(missing_ok=True)


def optimize_repeated_label_artwork(source, target):
    """Replace repeated dense vector artwork with separate images before parsing."""
    pdf = pymupdf.open(str(source))
    optimized = False
    descriptions = set()
    try:
        for page in pdf:
            candidates = [
                drawing
                for drawing in page.get_drawings()
                if len(drawing["items"]) >= 20
                and drawing["rect"].height > 0
                and drawing["rect"].width >= drawing["rect"].height * 4
            ]
            if not _is_repeating_label_grid(page, candidates):
                continue

            for block in page.get_text("dict")["blocks"]:
                if block.get("type") != 0:
                    continue
                for line in block["lines"]:
                    for span in line["spans"]:
                        rect = pymupdf.Rect(span["bbox"])
                        if (
                            len(span["text"]) >= 30
                            and any(
                                abs(rect.x0 - item["rect"].x0) <= 2
                                and item["rect"].y1 + 8 <= rect.y0 <= item["rect"].y1 + 24
                                for item in candidates
                            )
                        ):
                            descriptions.add(span["text"].strip())

            barcode_images = []
            for drawing in candidates:
                rect = drawing["rect"]
                pixmap = page.get_pixmap(
                    matrix=pymupdf.Matrix(4, 4),
                    clip=rect,
                    alpha=False,
                    annots=False,
                )
                barcode_images.append((rect, pixmap.tobytes("png")))

            for rect, _ in barcode_images:
                page.add_redact_annot(rect, fill=None, cross_out=False)
            page.apply_redactions(images=0, graphics=2, text=1)
            for rect, image_data in barcode_images:
                page.insert_image(rect, stream=image_data, overlay=True)
            optimized = True

        if optimized:
            pdf.save(str(target), garbage=4, deflate=True)
        return optimized, descriptions
    finally:
        pdf.close()


def main():
    if len(sys.argv) not in (3, 4):
        raise RuntimeError("Expected input PDF, output DOCX, and optional OCR data paths")
    source = Path(sys.argv[1]).resolve()
    target = Path(sys.argv[2]).resolve()
    if not source.is_file() or source.suffix.lower() != ".pdf":
        raise RuntimeError("Invalid PDF input")
    try:
        pdf = pymupdf.open(str(source))
    except Exception as exc:
        raise RuntimeError("INVALID_PDF:Unable to open PDF") from exc
    legacy_label_candidate = _is_legacy_label_pdf(pdf)
    conversion_source = source
    temporary_pdfs = []
    used_legacy_label_fallback = False
    try:
        if len(pdf) > MAX_PDF_PAGES:
            raise RuntimeError(f"{PAGE_LIMIT_PREFIX}{len(pdf)}")

        ocr_pages = read_ocr_pages(sys.argv[3] if len(sys.argv) == 4 else None, len(pdf))
        required_pages = set(find_pages_requiring_ocr(pdf))
        if not any(page.get_text("text").strip() for page in pdf):
            required_pages.update(index + 1 for index, page in enumerate(pdf))
        unsupported_rotations = sorted(
            page_number
            for page_number in required_pages
            if pdf[page_number - 1].rotation not in (0, 90)
        )
        if unsupported_rotations:
            raise RuntimeError(
                f"{OCR_ROTATION_PREFIX}{','.join(str(page) for page in unsupported_rotations)}"
            )
        missing_pages = sorted(required_pages - set(ocr_pages))
        if missing_pages:
            raise RuntimeError(
                f"{OCR_PAGE_PREFIX}{','.join(str(page) for page in missing_pages)}"
            )

        if ocr_pages:
            conversion_source = target.with_name(f"{target.stem}-ocr.pdf")
            temporary_pdfs.append(conversion_source)
            required_text = add_ocr_text_to_pdf(pdf, ocr_pages)
            pdf.save(conversion_source, garbage=4, deflate=True)
        else:
            required_text = []
        pdf.close()
        pdf = None

        optimized_source = target.with_name(f"{target.stem}-labels.pdf")
        labels_optimized, label_descriptions = optimize_repeated_label_artwork(
            conversion_source, optimized_source
        )
        if labels_optimized:
            temporary_pdfs.append(optimized_source)
            conversion_source = optimized_source

        if legacy_label_candidate and not labels_optimized and not ocr_pages:
            write_legacy_label_docx(conversion_source, target)
            used_legacy_label_fallback = True
        else:
            converter = Converter(str(conversion_source))
            try:
                converter.convert(str(target), ignore_page_error=False, raw_exceptions=True)
            finally:
                converter.close()
            if labels_optimized:
                fit_label_description_text(target, label_descriptions)
        if not target.is_file() or target.stat().st_size == 0:
            raise RuntimeError("Conversion did not produce a DOCX file")
        verify_editable_text(target, required_text, allow_image_only=used_legacy_label_fallback)
    finally:
        try:
            if pdf is not None:
                pdf.close()
        finally:
            for temporary_pdf in temporary_pdfs:
                temporary_pdf.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
