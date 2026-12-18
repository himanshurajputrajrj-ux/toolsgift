import os
import json
import re
import subprocess
import sys
import tempfile
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler
from pathlib import Path

MAX_PDF_PAGES = 20
MAX_PDF_BYTES = 4 * 1024 * 1024
MAX_OCR_BYTES = 2 * 1024 * 1024
MAX_MULTIPART_BYTES = 4_500_000


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_MULTIPART_BYTES:
                return self.reply(413, b"PDF and OCR upload data must total 4.5 MB or less.")
            content_type = self.headers.get("Content-Type", "")
            if "multipart/form-data" not in content_type:
                return self.reply(400, b"Upload a PDF file.")
            body = self.rfile.read(length)
            message = BytesParser(policy=default).parsebytes(
                ("Content-Type: " + content_type + "\r\nMIME-Version: 1.0\r\n\r\n").encode() + body
            )
            pdf_data = None
            ocr_data = None
            filename = "document.pdf"
            for part in message.iter_parts():
                if part.get_content_disposition() != "form-data":
                    continue
                field_name = part.get_param("name", header="content-disposition")
                if field_name == "file":
                    filename = part.get_filename() or filename
                    pdf_data = part.get_payload(decode=True)
                elif field_name == "ocrPages":
                    ocr_data = part.get_payload(decode=True)
            if not pdf_data or not filename.lower().endswith(".pdf"):
                return self.reply(400, b"Please upload a PDF file.")
            if len(pdf_data) > MAX_PDF_BYTES:
                return self.reply(413, b"PDF files must be 4 MB or smaller.")
            if b"%PDF-" not in pdf_data[:1024]:
                return self.reply(400, b"The uploaded file is not a valid PDF.")
            if ocr_data and len(ocr_data) > MAX_OCR_BYTES:
                return self.reply(413, b"OCR data exceeds the supported 2 MB limit.")
            with tempfile.TemporaryDirectory() as tmp:
                src, dst = Path(tmp) / "input.pdf", Path(tmp) / "output.docx"
                src.write_bytes(pdf_data)
                ocr_path = None
                if ocr_data:
                    try:
                        ocr_payload = json.loads(ocr_data)
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        return self.reply(400, b"Invalid OCR data.")
                    if not isinstance(ocr_payload, list):
                        return self.reply(400, b"Invalid OCR data.")
                    ocr_path = Path(tmp) / "ocr-pages.json"
                    ocr_path.write_bytes(ocr_data)
                script = Path.cwd() / "scripts" / "pdf_to_word.py"
                env = os.environ.copy()
                deps = [str(p) for p in Path("/tmp/_vc_deps").glob("**/site-packages")]
                env["PYTHONPATH"] = os.pathsep.join(deps + sys.path + [env.get("PYTHONPATH", "")])
                command = [sys.executable, str(script), str(src), str(dst)]
                if ocr_path:
                    command.append(str(ocr_path))
                result = subprocess.run(command, capture_output=True, text=True, timeout=50, env=env)
                if result.returncode != 0 or not dst.is_file() or dst.stat().st_size == 0:
                    print("PDF conversion failed:", result.stderr[-4000:])
                    if "INVALID_PDF:" in result.stderr:
                        return self.reply(400, b"The uploaded PDF could not be read.")
                    match = re.search(r"OCR_REQUIRED_PAGES:([0-9,]+)", result.stderr)
                    if match:
                        pages = [int(page) for page in match.group(1).split(",")]
                        response = json.dumps({
                            "code": "OCR_REQUIRED",
                            "error": "This PDF contains scanned pages. Run local OCR to continue.",
                            "pages": pages,
                        }).encode("utf-8")
                        return self.reply(422, response, "application/json; charset=utf-8")
                    page_match = re.search(r"PDF_PAGE_LIMIT:(\d+)", result.stderr)
                    if page_match:
                        page_count = int(page_match.group(1))
                        response = json.dumps({
                            "code": "PDF_PAGE_LIMIT",
                            "error": f"This PDF has {page_count} pages. The current converter supports up to {MAX_PDF_PAGES} pages per file to stay within its processing limit. Split the PDF and convert each part.",
                        }).encode("utf-8")
                        return self.reply(422, response, "application/json; charset=utf-8")
                    rotation_match = re.search(
                        r"OCR_UNSUPPORTED_ROTATION_PAGES:([0-9,]+)", result.stderr
                    )
                    if rotation_match:
                        pages = [int(page) for page in rotation_match.group(1).split(",")]
                        response = json.dumps({
                            "code": "OCR_ROTATION_UNSUPPORTED",
                            "error": f"OCR on scanned pages {', '.join(map(str, pages))} rotated 180 or 270 degrees cannot be positioned reliably by the current Word converter. Rotate those pages upright and upload the PDF again.",
                            "pages": pages,
                        }).encode("utf-8")
                        return self.reply(422, response, "application/json; charset=utf-8")
                    if re.search(
                        r"Invalid OCR|OCR did not recognize|OCR data exceeds",
                        result.stderr,
                    ):
                        return self.reply(400, b"OCR data is invalid or does not contain positioned text.")
                    if re.search(
                        r"contains no editable text|OCR text was not preserved",
                        result.stderr,
                    ):
                        response = json.dumps({
                            "code": "EDITABLE_TEXT_NOT_PRESERVED",
                            "error": "The converter could not preserve all recognized text as editable Word content. Try a different PDF or rotate scanned pages upright before uploading.",
                        }).encode("utf-8")
                        return self.reply(422, response, "application/json; charset=utf-8")
                    return self.reply(500, b"Conversion failed. Please try another readable PDF.")
                if dst.stat().st_size > 4_500_000:
                    response = json.dumps({
                        "code": "OUTPUT_TOO_LARGE",
                        "error": "The converted Word file exceeds Vercel's 4.5 MB response limit. Try a smaller or simpler PDF.",
                    }).encode("utf-8")
                    return self.reply(422, response, "application/json; charset=utf-8")
                data = dst.read_bytes()
            safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in Path(filename).stem) or "document"
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
            self.send_header("Content-Disposition", 'attachment; filename="' + safe + '.docx"')
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
        except subprocess.TimeoutExpired:
            self.reply(504, b"Conversion exceeded the 50-second processing limit. Try a smaller or simpler PDF.")
        except Exception as exc:
            print("PDF-to-Word error:", repr(exc))
            self.reply(500, b"Conversion failed. Please try again.")
    def reply(self, status, body, content_type="text/plain; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)
