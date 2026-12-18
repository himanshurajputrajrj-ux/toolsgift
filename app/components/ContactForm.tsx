"use client";

import { useState, type FormEvent } from "react";

type ContactFormProps = {
  initialName: string;
  initialEmail: string;
};

type ContactResponse = {
  ok?: boolean;
  error?: {
    code?: string;
    field?: string;
  };
};

function getErrorMessage(code?: string): string {
  switch (code) {
    case "invalid_name":
      return "Enter a name between 2 and 80 characters.";
    case "invalid_email":
      return "Enter a valid email address.";
    case "invalid_subject":
      return "Enter a subject between 3 and 120 characters.";
    case "invalid_message":
      return "Enter a message between 10 and 5,000 characters.";
    case "rate_limited":
      return "You have sent several messages recently. Please try again later.";
    case "not_authenticated":
      return "Your session has expired. Log in again to send your message.";
    case "email_not_configured":
      return "Contact email delivery is not configured yet. Your message was not sent.";
    case "email_delivery_failed":
      return "We could not send your message. It was not submitted; please try again later.";
    case "invalid_request":
    case "spam_detected":
      return "Please check the form and try again.";
    default:
      return "We could not send your message. Please try again later.";
  }
}

const inputClassName =
  "mt-2 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-[#c9a227] focus:ring-2 focus:ring-[#c9a227]/20";

export function ContactForm({ initialName, initialEmail }: ContactFormProps) {
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function clearNotices() {
    setError(null);
    setSuccess(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy) {
      return;
    }

    setBusy(true);
    clearNotices();

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, subject, message, website }),
      });
      const result = (await response.json().catch(() => null)) as
        | ContactResponse
        | null;

      if (!response.ok || result?.ok !== true) {
        setError(getErrorMessage(result?.error?.code));
        return;
      }

      setSuccess("Your message was sent to the ToolsGift team.");
      setSubject("");
      setMessage("");
      setWebsite("");
    } catch {
      setError("We could not send your message. Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} aria-busy={busy} className="space-y-5">
      <div>
        <label htmlFor="contact-name" className="font-medium text-slate-900">
          Name
        </label>
        <input
          id="contact-name"
          name="name"
          type="text"
          autoComplete="name"
          required
          minLength={2}
          maxLength={80}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            clearNotices();
          }}
          className={inputClassName}
        />
      </div>

      <div>
        <label htmlFor="contact-email" className="font-medium text-slate-900">
          Email
        </label>
        <input
          id="contact-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            clearNotices();
          }}
          className={inputClassName}
        />
      </div>

      <div>
        <label htmlFor="contact-subject" className="font-medium text-slate-900">
          Subject
        </label>
        <input
          id="contact-subject"
          name="subject"
          type="text"
          required
          minLength={3}
          maxLength={120}
          value={subject}
          onChange={(event) => {
            setSubject(event.target.value);
            clearNotices();
          }}
          className={inputClassName}
        />
      </div>

      <div>
        <label htmlFor="contact-message" className="font-medium text-slate-900">
          Message
        </label>
        <textarea
          id="contact-message"
          name="message"
          required
          minLength={10}
          maxLength={5000}
          rows={7}
          value={message}
          onChange={(event) => {
            setMessage(event.target.value);
            clearNotices();
          }}
          className={inputClassName}
        />
        <p className="mt-1 text-right text-sm text-slate-500">
          {message.length}/5000
        </p>
      </div>

      <div
        aria-hidden="true"
        className="absolute left-[-10000px] top-auto h-px w-px overflow-hidden"
      >
        <label htmlFor="contact-website">Leave this field empty</label>
        <input
          id="contact-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(event) => setWebsite(event.target.value)}
        />
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}
      {success && (
        <p role="status" aria-live="polite" className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          {success}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#202124] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#c9a227] hover:text-[#202124] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Sending..." : "Submit"}
      </button>
    </form>
  );
}
