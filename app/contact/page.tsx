import type { Metadata } from "next";
import Link from "next/link";

import { ContactForm } from "@/app/components/ContactForm";
import { getSessionUser } from "@/app/lib/auth/dal";

export const metadata: Metadata = {
  title: "Contact Us",
  description:
    "Contact the ToolsGift team for questions, feedback, suggestions, or issues related to our image and PDF tools.",
  alternates: {
    canonical: "/contact",
  },
};

export default async function ContactPage() {
  const current = await getSessionUser();

  return (
    <main className="min-h-screen bg-slate-50">
      <article className="mx-auto max-w-4xl px-6 py-16">
        <div className="rounded-2xl bg-white p-8 shadow-sm sm:p-12">
          <h1 className="text-4xl font-bold text-slate-900">Contact Us</h1>
          <p className="mt-4 text-lg leading-8 text-slate-600">
            Send the ToolsGift team a message about a question, suggestion, or
            issue. Sign in to your account to use the contact form.
          </p>

          {current ? (
            <section className="mt-8">
              <ContactForm
                initialName={current.user.name}
                initialEmail={current.user.email}
              />
            </section>
          ) : (
            <section className="mt-8 rounded-xl border border-slate-200 bg-slate-50 p-6">
              <h2 className="text-xl font-semibold text-slate-900">
                Sign in to contact us
              </h2>
              <p className="mt-2 leading-7 text-slate-600">
                You need to be signed in to access and submit the contact form.
                After login, you will return to this page.
              </p>
              <Link
                href="/login?next=%2Fcontact"
                className="mt-5 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#202124] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#c9a227] hover:text-[#202124]"
              >
                Login
              </Link>
            </section>
          )}
        </div>
      </article>
    </main>
  );
}
