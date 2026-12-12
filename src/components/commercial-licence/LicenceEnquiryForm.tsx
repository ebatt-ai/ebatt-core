"use client";

import React, { useState, type FormEvent } from "react";

/**
 * The /commercial-licence enquiry form (EBATT-579). Labels and the confirmation are section 4 of
 * the programme's APPENDIX-CORRECTIONS-2026-10-03.md; the button and error strings are the site's
 * existing contact-form strings (src/components/contact/ContactPageClient.tsx), reused, not written.
 */
export const ENQUIRY_ENDPOINT = "/api/v1/commercial-licence/enquiries";

const FIELDS = [
  { key: "name", label: "Name", type: "text", autoComplete: "name", maxLength: 200 },
  { key: "company", label: "Company", type: "text", autoComplete: "organization", maxLength: 200 },
  { key: "email", label: "Email", type: "email", autoComplete: "email", maxLength: 254 },
] as const;
const MESSAGE_LABEL = "What do you want to run, and who will use it?";
const CONFIRMATION =
  "Thank you. You will get a written answer with a price, a term and the boundaries of the grant.";
const ERROR_TOO_MANY = "Too many requests. Please try again later.";
const ERROR_GENERIC = "Something went wrong. Please try again.";
const ERROR_NETWORK = "Network error. Please check your connection and try again.";

type Values = Record<"name" | "company" | "email" | "message", string>;
const EMPTY: Values = { name: "", company: "", email: "", message: "" };
const LABEL = "mb-1 block text-sm font-medium text-foreground";
const CONTROL =
  "w-full rounded border border-[color:var(--border)] bg-transparent px-3 py-2 text-foreground";

/** POSTs the trimmed enquiry. Returns null when filed, else the visitor-facing error string. */
async function submitEnquiry(values: Values): Promise<string | null> {
  try {
    const res = await fetch(ENQUIRY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: values.name.trim(),
        company: values.company.trim(),
        email: values.email.trim(),
        message: values.message.trim(),
      }),
    });
    if (res.ok) return null;
    return res.status === 429 ? ERROR_TOO_MANY : ERROR_GENERIC;
  } catch {
    // A rejected fetch is a transport failure; the visitor sees the network message.
    return ERROR_NETWORK;
  }
}

/** Client island: four fields, one submit, a confirmation in place of the form once filed. */
export function LicenceEnquiryForm(): React.JSX.Element {
  const [values, setValues] = useState<Values>(EMPTY);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof Values) => (e: { target: { value: string } }): void =>
    setValues((v) => ({ ...v, [key]: e.target.value }));

  async function onSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (state === "sending") return;
    setState("sending");
    setError(null);
    const err = await submitEnquiry(values);
    if (err === null) {
      setState("sent");
      return;
    }
    setError(err);
    setState("idle");
  }

  if (state === "sent") {
    return <p role="status" className="mb-4 max-w-[68ch] text-foreground">{CONFIRMATION}</p>;
  }
  return (
    <form onSubmit={onSubmit} className="mb-4 max-w-[68ch] space-y-4">
      {FIELDS.map((f) => (
        <div key={f.key}>
          <label htmlFor={`enquiry-${f.key}`} className={LABEL}>{f.label}</label>
          <input id={`enquiry-${f.key}`} name={f.key} type={f.type} autoComplete={f.autoComplete}
            maxLength={f.maxLength} required value={values[f.key]} onChange={set(f.key)}
            className={CONTROL} />
        </div>
      ))}
      <div>
        <label htmlFor="enquiry-message" className={LABEL}>{MESSAGE_LABEL}</label>
        <textarea id="enquiry-message" name="message" rows={6} maxLength={5000} required
          value={values.message} onChange={set("message")} className={CONTROL} />
      </div>
      {error ? <p role="alert" className="text-foreground">{error}</p> : null}
      <button type="submit" disabled={state === "sending"}
        className="rounded border border-[color:var(--accent-light)] px-4 py-2 text-[color:var(--accent-light)] disabled:opacity-60">
        {state === "sending" ? "Sending..." : "Send Message"}
      </button>
    </form>
  );
}
