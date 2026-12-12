"use client";

import { useState } from "react";
import type { DesignReviewScope } from "@/lib/design-review/types";

export interface ReviewedDesignFormProps {
  priceLabel: string;
  termsVersion: string;
}

const SCOPES: ReadonlyArray<{ value: DesignReviewScope; label: string }> = [
  { value: "single_system", label: "One system" },
  { value: "by_quote", label: "More than one system" },
];

export default function ReviewedDesignForm({
  priceLabel,
  termsVersion,
}: ReviewedDesignFormProps): React.ReactElement {
  const [scope, setScope] = useState<DesignReviewScope>("single_system");
  const [notes, setNotes] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [orderId, setOrderId] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!accepted || submitting) return;
    setSubmitting(true);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/design-reviews", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          termsAccepted: true,
          ...(notes.trim() ? { notes } : {}),
        }),
      });
      if (res.status === 201) {
        const data = (await res.json()) as { result?: { orderId?: string } };
        const id = data.result?.orderId;
        if (typeof id === "string" && id.length > 0) {
          setOrderId(id);
          return;
        }
        setMessage("Could not place the order.");
        return;
      }
      setMessage(
        res.status === 404
          ? "This offer is not available."
          : res.status === 401
            ? "Please sign in to place an order."
            : "Could not place the order.",
      );
    } catch {
      setMessage("Could not place the order.");
    } finally {
      setSubmitting(false);
    }
  }

  if (orderId) {
    return <p>Order received. Reference: {orderId}.</p>;
  }

  return (
    <form onSubmit={handleSubmit} className="mt-8 max-w-[68ch] space-y-4">
      <div>
        <label htmlFor="reviewed-design-scope">Scope</label>
        <select
          id="reviewed-design-scope"
          value={scope}
          onChange={(event) => setScope(event.target.value as DesignReviewScope)}
        >
          {SCOPES.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="reviewed-design-notes">Notes (optional)</label>
        <textarea
          id="reviewed-design-notes"
          maxLength={2000}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </div>
      <label>
        <input
          type="checkbox"
          checked={accepted}
          onChange={(event) => setAccepted(event.target.checked)}
        />
        I accept the terms (version {termsVersion})
      </label>
      {message ? <p role="alert">{message}</p> : null}
      <button type="submit" disabled={!accepted || submitting}>
        Request review — {priceLabel}
      </button>
    </form>
  );
}
