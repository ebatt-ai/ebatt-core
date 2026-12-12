"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useMfrAuthCheck } from "@/hooks/useMfrAuthCheck";
import ManufacturerResponseForm from "./ManufacturerResponseForm";
import VendorSchedulesSection from "./VendorSchedulesSection";
import type { ManufacturerRfqRow } from "../../../generated/types";

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

const URGENCY_COLORS: Record<string, string> = {
  urgent: "bg-red-500/20 text-red-300 border-red-500/40",
  high: "bg-orange-500/20 text-orange-300 border-orange-500/40",
  standard: "bg-slate-700/50 text-slate-300 border-slate-600",
  low: "bg-slate-800 text-slate-400 border-slate-700",
};

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider mb-3">{title}</h2>
      {children}
    </div>
  );
}

function SpecRow({ label, value }: { label: string; value: React.ReactNode }): React.ReactElement | null {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex justify-between py-1.5 border-b border-slate-700/50 last:border-0">
      <span className="text-slate-400 text-sm">{label}</span>
      <span className="text-white text-sm font-medium text-right">{value}</span>
    </div>
  );
}

interface Props {
  rfqId: string;
}

export default function ManufacturerRfqDetailClient({ rfqId }: Props): React.ReactElement {
  const { state: authState } = useMfrAuthCheck();
  const [rfq, setRfq] = useState<ManufacturerRfqRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchRfq = useCallback(() => {
    setLoading(true);
    setError(null);

    fetch(`/api/v1/manufacturer/rfqs/${rfqId}`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (res) => {
        if (res.status === 404) {
          setError("RFQ not found or you do not have access to this request.");
          return;
        }
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
        }
        const data = await res.json();
        setRfq(data.result?.rfq ?? null);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load RFQ details");
      })
      .finally(() => setLoading(false));
  }, [rfqId]);

  useEffect(() => {
    if (authState !== "authenticated") return;
    fetchRfq();
  }, [authState, fetchRfq]);

  const handleSubmitted = useCallback(() => {
    fetchRfq();
  }, [fetchRfq]);

  if (authState === "loading" || (authState === "authenticated" && loading)) {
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
          <div className="text-amber-400 text-lg font-medium">Manufacturer login required</div>
          <p className="text-slate-400">Please log in to view this RFQ.</p>
          <Link
            href="/manufacturer/login"
            className="inline-block px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors"
          >
            Log in
          </Link>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-slate-950">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <Link href="/manufacturer/portal" className="text-sm text-blue-400 hover:text-blue-300 mb-4 inline-block">
            &larr; Back to Dashboard
          </Link>
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-red-300">
            {error}
          </div>
        </div>
      </div>
    );
  }

  if (!rfq) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400">RFQ not found</div>
      </div>
    );
  }

  let designConstraints: Record<string, unknown> | null = null;
  if (rfq.designConstraintsJson) {
    try {
      designConstraints = JSON.parse(rfq.designConstraintsJson);
    } catch {
      /* ignore parse errors */
    }
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Link href="/manufacturer/portal" className="text-sm text-blue-400 hover:text-blue-300 mb-4 inline-block">
          &larr; Back to Dashboard
        </Link>

        <div className="flex items-start justify-between gap-3 mb-6">
          <h1 className="text-2xl font-bold text-white">{rfq.title}</h1>
          <span className={`shrink-0 px-2.5 py-1 rounded text-xs font-medium border ${URGENCY_COLORS[rfq.urgency] ?? URGENCY_COLORS.standard}`}>
            {rfq.urgency}
          </span>
        </div>

        <div className="space-y-4">
          <Section title="Buyer">
            <SpecRow label="Name" value={rfq.buyerName ?? "Name not given"} />
            {rfq.buyerCompany ? <SpecRow label="Company" value={rfq.buyerCompany} /> : null}
          </Section>

          <Section title="Battery Requirements">
            <SpecRow label="Chemistry" value={rfq.chemistry} />
            <SpecRow label="System Voltage" value={rfq.systemVoltage ? `${rfq.systemVoltage}V` : null} />
            <SpecRow label="Minimum Capacity" value={rfq.minCapacityAh ? `${rfq.minCapacityAh} Ah` : null} />
            <SpecRow label="Quantity" value={rfq.quantity} />
            <SpecRow label="Cells per String" value={rfq.cellsPerString} />
            <SpecRow label="Application Type" value={rfq.applicationType} />
          </Section>

          <Section title="Delivery Requirements">
            <SpecRow label="Region" value={rfq.deliveryRegion} />
            <SpecRow label="Country" value={rfq.deliveryCountry} />
            <SpecRow label="City" value={rfq.deliveryCity} />
            <SpecRow label="Required By" value={rfq.requiredByDate} />
          </Section>

          {rfq.requirementsText && (
            <Section title="Additional Requirements">
              <p className="text-slate-300 text-sm whitespace-pre-wrap">{rfq.requirementsText}</p>
            </Section>
          )}

          {designConstraints && Object.keys(designConstraints).length > 0 && (
            <Section title="Design Constraints">
              {Object.entries(designConstraints).map(([key, val]) => (
                <SpecRow key={key} label={key} value={typeof val === "object" ? JSON.stringify(val) : String(val)} />
              ))}
            </Section>
          )}

          <Section title="RFQ Details">
            <SpecRow label="Source" value={rfq.sourceType} />
            <SpecRow label="Quote Status" value={rfq.quoteStatus} />
            <SpecRow label="Your Status" value={rfq.junctionStatus} />
            <SpecRow label="Received" value={rfq.sentAt ? formatDate(rfq.sentAt) : formatDate(rfq.createdAt)} />
            <SpecRow label="Expires" value={rfq.expiresAt ? formatDate(rfq.expiresAt) : "No expiry"} />
          </Section>

          {/* Technical schedules: download the buyer's blanks, upload completions.
              Shown for every junctionStatus — a targeted vendor may still owe a
              schedule after responding or declining (EBATT-333 Sprint 5). */}
          <VendorSchedulesSection rfqId={rfqId} />

          {/* Response form, declined state, or already-responded info */}
          {rfq.junctionStatus === "responded" ? (
            <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 text-center">
              <p className="text-green-400 text-sm font-medium">You have already submitted a response to this RFQ.</p>
            </div>
          ) : rfq.junctionStatus === "declined" ? (
            <div className="rounded-lg border border-slate-600 bg-slate-800/50 p-4 text-center">
              <p className="text-slate-400 text-sm font-medium">You declined this RFQ.</p>
            </div>
          ) : (
            <DeclineOrRespond rfqId={rfqId} rfq={rfq} onAction={handleSubmitted} />
          )}
        </div>
      </div>
    </div>
  );
}

function DeclineOrRespond({
  rfqId,
  rfq,
  onAction,
}: {
  rfqId: string;
  rfq: ManufacturerRfqRow;
  onAction: () => void;
}): React.ReactElement {
  const [showDecline, setShowDecline] = useState(false);
  const [declineReason, setDeclineReason] = useState("");
  const [declining, setDeclining] = useState(false);
  const [declineError, setDeclineError] = useState<string | null>(null);

  async function handleDecline(): Promise<void> {
    setDeclining(true);
    setDeclineError(null);
    try {
      const res = await fetch(`/api/v1/manufacturer/rfqs/${rfqId}/decline`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(declineReason ? { reason: declineReason } : {}),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }
      onAction();
    } catch (err) {
      setDeclineError(err instanceof Error ? err.message : "Failed to decline RFQ");
    } finally {
      setDeclining(false);
    }
  }

  if (showDecline) {
    return (
      <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4 space-y-3">
        <h3 className="text-sm font-semibold text-slate-300">Decline this RFQ</h3>
        <textarea value={declineReason} onChange={(e) => setDeclineReason(e.target.value)}
          placeholder="Reason for declining (optional)" maxLength={1000} rows={3}
          className="w-full rounded-lg bg-slate-900 border border-slate-700 text-white text-sm px-3 py-2 placeholder:text-slate-500 focus:outline-none focus:border-blue-500" />
        {declineError && <p className="text-red-400 text-sm">{declineError}</p>}
        <div className="flex gap-2">
          <button onClick={handleDecline} disabled={declining}
            className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition-colors disabled:opacity-50">
            {declining ? "Declining..." : "Confirm Decline"}
          </button>
          <button onClick={() => { setShowDecline(false); setDeclineError(null); }} disabled={declining}
            className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-300 text-sm font-medium transition-colors disabled:opacity-50">
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <ManufacturerResponseForm rfqId={rfqId} rfq={rfq} onSubmitted={onAction} />
      <div className="text-center">
        <button onClick={() => setShowDecline(true)} className="text-sm text-slate-500 hover:text-slate-400 transition-colors">
          Decline this RFQ
        </button>
      </div>
    </div>
  );
}
