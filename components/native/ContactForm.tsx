"use client";

// The contact form: posts to the site's own Worker (/api/_site/contact), which
// stores the message in D1 and answers with the storage result, written into
// the status line.
import { useState } from "react";
import type { UiStrings } from "@/lib/ui-strings";

export function ContactForm({ t }: { t: UiStrings }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setStatus("sending");
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setStatus("sent");
      form.reset();
    } catch {
      setStatus("error");
    }
  }

  return (
    <form className="st-form" data-shipsite-contact onSubmit={submit}>
      <label className="st-field">
        <span className="st-field-label">{t.formEmailLabel}</span>
        <input type="email" name="email" required autoComplete="email" />
      </label>
      <label className="st-field">
        <span className="st-field-label">{t.formMessageLabel}</span>
        <textarea name="message" rows={6} required />
      </label>
      <button className="fx-btn fx-btn-primary" type="submit" disabled={status === "sending"}>
        {status === "sending" ? t.formSending : t.formSend}
      </button>
      <p data-shipsite-status role="status" aria-live="polite" className="st-form-status">
        {status === "sent" ? t.formSent : status === "error" ? t.formError : ""}
      </p>
    </form>
  );
}
