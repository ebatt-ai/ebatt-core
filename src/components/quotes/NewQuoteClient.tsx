"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuthCheck } from "@/hooks/useAuthCheck";
import QuoteSourceCard from "./QuoteSourceCard";
import { CHEMISTRIES, REGIONS, FormField, UrgencySelector, inputClass } from "./QuoteFormFields";
import { buildCreateQuoteBody, buildQuoteFieldsBody, readProjectIdParam } from "@/lib/quotes/new-quote-body";
import { findContactDetail } from "@/lib/quotes/contact-detect";

interface DraftQuote {
  id: string;
  title: string;
  sourceType: string;
  sourceDataJson: string | null;
  chemistry: string | null;
  systemVoltage: number | null;
  minCapacityAh: number | null;
  quantity: number;
  deliveryRegion: string | null;
  urgency: string;
  requirementsText: string | null;
}

export default function NewQuoteClient(): React.ReactElement {
  const { state: authState } = useAuthCheck();
  const searchParams = useSearchParams();
  const router = useRouter();
  const draftId = searchParams.get("draftId");
  // EBATT-771 (Q1): the project page's "Create RFQ" opens this form with ?projectId=. A draft keeps
  // the project it was created with, so the parameter is read on the create path only.
  const projectId = draftId ? null : readProjectIdParam(searchParams.get("projectId"));

  const [draft, setDraft] = useState<DraftQuote | null>(null);
  const [draftLoading, setDraftLoading] = useState(!!draftId);

  const [title, setTitle] = useState("");
  const [chemistry, setChemistry] = useState("");
  const [systemVoltage, setSystemVoltage] = useState("");
  const [minCapacityAh, setMinCapacityAh] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [deliveryRegion, setDeliveryRegion] = useState("");
  const [urgency, setUrgency] = useState("standard");
  const [requirementsText, setRequirementsText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const contactDetail = findContactDetail(title) ?? findContactDetail(requirementsText);

  useEffect(() => {
    if (!draftId || authState !== "authenticated") return;
    setDraftLoading(true);
    fetch(`/api/v1/quotes/${draftId}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Draft not found");
        const data = await res.json();
        const q = data.result?.quote;
        if (q) {
          setDraft(q);
          setTitle(q.title ?? "");
          setChemistry(q.chemistry ?? "");
          setSystemVoltage(q.systemVoltage ? String(q.systemVoltage) : "");
          setMinCapacityAh(q.minCapacityAh ? String(q.minCapacityAh) : "");
          setQuantity(String(q.quantity ?? 1));
          setDeliveryRegion(q.deliveryRegion ?? "");
          setUrgency(q.urgency ?? "standard");
          setRequirementsText(q.requirementsText ?? "");
        }
      })
      .catch(() => setError("Could not load draft. Creating a new quote instead."))
      .finally(() => setDraftLoading(false));
  }, [draftId, authState]);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      if (!title.trim()) throw new Error("Title is required");

      const body = buildQuoteFieldsBody({
        title, chemistry, systemVoltage, minCapacityAh, quantity, deliveryRegion, urgency, requirementsText,
      });

      if (draft) {
        const res = await fetch(`/api/v1/quotes/${draft.id}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          throw new Error(errData?.error?.message ?? `Update failed (${res.status})`);
        }
        router.push(`/quotes/${draft.id}`);
      } else {
        const res = await fetch("/api/v1/quotes", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildCreateQuoteBody(body, projectId)),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          throw new Error(errData?.error?.message ?? `Creation failed (${res.status})`);
        }
        const data = await res.json();
        const newId = data.result?.id;
        router.push(newId ? `/quotes/${newId}` : "/quotes");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save quote");
    } finally {
      setSubmitting(false);
    }
  }

  if (authState === "loading" || draftLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400">Loading...</div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="max-w-md text-center space-y-4">
          <div className="text-amber-400 text-lg font-medium">Sign in required</div>
          <p className="text-slate-400">Create a free account to request battery quotes.</p>
          <div className="flex gap-3 justify-center">
            <Link href="/auth/signup" className="btn-primary">Create Free Account</Link>
            <Link href="/auth/login" className="text-blue-400 hover:text-blue-300 px-4 py-2">Log in</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-4">
          <Link href="/quotes" className="text-sm text-blue-400 hover:text-blue-300">
            &larr; Back to Quotes
          </Link>
        </div>

        <h1 className="text-2xl font-bold text-white mb-6">
          {draft ? "Edit Quote Request" : "New Quote Request"}
        </h1>

        {projectId && (
          <p data-testid="new-quote-project-link" className="mb-6 text-sm text-slate-300">
            This quote request will be filed on your project.{" "}
            <Link href={`/projects/${encodeURIComponent(projectId)}`} className="text-blue-400 hover:text-blue-300">
              View project
            </Link>
          </p>
        )}

        {draft && draft.sourceType !== "manual" && (
          <div className="mb-6">
            <QuoteSourceCard sourceType={draft.sourceType} sourceDataJson={draft.sourceDataJson} />
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <FormField label="Quote Title *">
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., 48V VRLA Battery Pack for Substation"
              className={inputClass} maxLength={200} required />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Battery Chemistry">
              <select value={chemistry} onChange={(e) => setChemistry(e.target.value)} className={inputClass}>
                {CHEMISTRIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </FormField>
            <FormField label="System Voltage (V)">
              <input type="number" value={systemVoltage} onChange={(e) => setSystemVoltage(e.target.value)}
                placeholder="e.g., 48" className={inputClass} min={1} />
            </FormField>
            <FormField label="Minimum Capacity (Ah)">
              <input type="number" value={minCapacityAh} onChange={(e) => setMinCapacityAh(e.target.value)}
                placeholder="e.g., 200" className={inputClass} min={0} step="any" />
            </FormField>
            <FormField label="Quantity">
              <input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)}
                className={inputClass} min={1} />
            </FormField>
          </div>

          <FormField label="Delivery Region">
            <select value={deliveryRegion} onChange={(e) => setDeliveryRegion(e.target.value)} className={inputClass}>
              {REGIONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </FormField>

          <FormField label="Urgency">
            <UrgencySelector value={urgency} onChange={setUrgency} />
          </FormField>

          <FormField label="Additional Requirements">
            <textarea value={requirementsText} onChange={(e) => setRequirementsText(e.target.value)}
              placeholder="Describe any specific requirements: compliance standards, operating environment, certifications needed..."
              className={`${inputClass} h-24 resize-y`} maxLength={5000} />
          </FormField>

          {contactDetail !== null && (
            <div
              role="status"
              data-testid="contact-detail-warning"
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200 text-sm"
            >
              Your title or requirements look like they contain{" "}
              {contactDetail === "email" ? "an email address" : "a phone number"}. Recipients will
              see this text as you typed it; remove it if you do not want it shared. We do not
              check uploaded files.
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button type="submit" disabled={submitting} className="btn-primary disabled:opacity-50">
              {submitting ? "Saving..." : draft ? "Save & Review" : "Create Quote Request"}
            </button>
            <Link href="/quotes" className="text-slate-400 hover:text-slate-300 px-4 py-2 text-sm">Cancel</Link>
          </div>
        </form>
      </div>
    </div>
  );
}
