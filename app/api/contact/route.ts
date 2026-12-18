import { readSession } from "@/app/lib/auth/session";
import {
  consumeRateLimit,
  rateLimitKey,
} from "@/app/lib/auth/rate-limit";
import { isSameOrigin } from "@/app/lib/auth/api";
import { validateEmail, validateName } from "@/app/lib/auth/validate";
import { sendContactEmail } from "@/app/lib/auth/email";

export const runtime = "nodejs";

const MAX_REQUEST_BYTES = 16 * 1024;
const CONTACT_RECIPIENT = "support.toolsgift@gmail.com";
const RATE_WINDOW_MS = 60 * 60 * 1000;

type ContactBody = {
  name?: unknown;
  email?: unknown;
  subject?: unknown;
  message?: unknown;
  website?: unknown;
};

function jsonError(
  status: number,
  code: string,
  field?: string
): Response {
  return Response.json(
    {
      ok: false,
      error: field ? { code, field } : { code },
    },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    }
  );
}

function tooLarge(request: Request): boolean {
  const value = request.headers.get("content-length");
  if (!value) return false;
  const length = Number(value);
  return Number.isFinite(length) && length > MAX_REQUEST_BYTES;
}

async function readLimitedJson(
  request: Request
): Promise<{ body: ContactBody | null; tooLarge: boolean }> {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return { body: null, tooLarge: false };
  }

  if (tooLarge(request)) {
    return { body: null, tooLarge: true };
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return { body: null, tooLarge: false };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    totalBytes += value.byteLength;
    if (totalBytes > MAX_REQUEST_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { body: null, tooLarge: true };
    }

    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { body: null, tooLarge: false };
    }
    return { body: parsed as ContactBody, tooLarge: false };
  } catch {
    return { body: null, tooLarge: false };
  }
}

function cleanSingleLine(value: string): boolean {
  return !/[\u0000-\u001f\u007f]/.test(value);
}

function cleanMessage(value: string): boolean {
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/i.test(value);
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!isSameOrigin(request)) {
      return jsonError(403, "invalid_request");
    }

    const current = await readSession();
    if (!current) {
      return jsonError(401, "not_authenticated");
    }

    if (
      !consumeRateLimit(
        `contact-user:${current.user.id}`,
        3,
        RATE_WINDOW_MS
      ) ||
      !consumeRateLimit(rateLimitKey(request, "contact-ip"), 10, RATE_WINDOW_MS)
    ) {
      return jsonError(429, "rate_limited");
    }

    const parsed = await readLimitedJson(request);
    if (parsed.tooLarge) {
      return jsonError(413, "invalid_request");
    }
    if (!parsed.body) {
      return jsonError(400, "invalid_request");
    }

    if (
      typeof parsed.body.website === "string" &&
      parsed.body.website.trim().length > 0
    ) {
      return jsonError(400, "spam_detected");
    }

    const name = validateName(parsed.body.name);
    if (!name.ok || !cleanSingleLine(name.value)) {
      return jsonError(400, "invalid_name", "name");
    }

    const email = validateEmail(parsed.body.email);
    if (!email.ok) {
      return jsonError(400, "invalid_email", "email");
    }

    const subject =
      typeof parsed.body.subject === "string"
        ? parsed.body.subject.trim()
        : "";
    if (
      subject.length < 3 ||
      subject.length > 120 ||
      !cleanSingleLine(subject)
    ) {
      return jsonError(400, "invalid_subject", "subject");
    }

    const message =
      typeof parsed.body.message === "string"
        ? parsed.body.message.replace(/\r\n?/g, "\n").trim()
        : "";
    if (
      message.length < 10 ||
      message.length > 5000 ||
      !cleanMessage(message)
    ) {
      return jsonError(400, "invalid_message", "message");
    }

    const delivery = await sendContactEmail(
      {
        name: name.value,
        email: email.value,
        subject,
        message,
      },
      CONTACT_RECIPIENT
    );

    if (!delivery.sent) {
      if (delivery.reason === "not_configured") {
        return jsonError(503, "email_not_configured");
      }
      return jsonError(502, "email_delivery_failed");
    }

    return Response.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return jsonError(500, "server_error");
  }
}
