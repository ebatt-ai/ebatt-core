"use client";

/**
 * Design Package detail view (EBATT-211 Phase 1).
 * Renders package status + item list and exposes Download / Refresh actions.
 *
 * Download/Refresh both drive the same GET /api/v1/design-package/data?workflowId=<id>
 * pipeline as the AI-chat DesignPackageCard, and handle the 402 payment gate by
 * surfacing a link to /credits. There is no server-side regenerate endpoint —
 * "Refresh" re-runs the client-side fetch + compilePackageBlob pipeline at the
 * same URL (the underlying row is idempotent per workflow).
 */
import React, { useCallback, useMemo, useState } from "react";
import type {
  DesignPackage,
  DesignPackageItemRow,
} from "@/lib/design-package/types";
import { CALCULATION_RECORD_LABEL } from "@/lib/reports/calculation-record-naming";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { siteSettingsOf } from "@/lib/tenant/site-settings";

/** User-facing labels for known doc_type values. */
const DOC_TYPE_LABELS: Record<string, string> = {
  sizing_report: "IEEE 485 Sizing Report",
  floor_plan: "Floor Plan Drawing",
  sld: "Single-Line Diagram",
  // EBATT-424 §2.2: the `compliance_cert` KEY is a persisted doc_type; only the
  // label moves to the calculation-record genre.
  compliance_cert: CALCULATION_RECORD_LABEL,
  installation_checklist: "Installation Checklist",
  maintenance_schedule: "Maintenance Schedule",
};

interface PaymentInfo {
  creditCost: number;
  creditsAvailable: number;
}

type ActionState = "idle" | "loading" | "payment_required" | "complete" | "error";

interface Props {
  package: DesignPackage;
  items: DesignPackageItemRow[];
}

export default function DesignPackageDetailClient({
  package: pkg,
  items,
}: Props): React.ReactElement {
  const [state, setState] = useState<ActionState>("idle");
  const [error, setError] = useState<string>("");
  const [payment, setPayment] = useState<PaymentInfo | null>(null);
  // EBATT-899 (BS-UI): on a waived site there is no /credits to send a buyer to, and a
  // server 402 is its own error to show rather than a purchase prompt.
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;

  const selectedTypes = useMemo(
    () => Array.from(new Set(items.map((it) => it.doc_type))),
    [items],
  );

  const runDownloadPipeline = useCallback(async (): Promise<void> => {
    if (!pkg.workflowId) {
      setError("This package has no workflow and cannot be downloaded.");
      setState("error");
      return;
    }
    setError("");
    setPayment(null);
    setState("loading");

    try {
      const url = `/api/v1/design-package/data?workflowId=${encodeURIComponent(pkg.workflowId)}`;
      const res = await fetch(url, { credentials: "include", cache: "no-store" });

      if (res.status === 402) {
        const body = (await res.json()) as {
          payment?: PaymentInfo;
          error?: { type?: string; message?: string };
        };
        setPayment(body.payment ?? { creditCost: 0, creditsAvailable: 0 });
        setError(body.error?.message ?? "Design package requires payment");
        setState("payment_required");
        return;
      }

      if (!res.ok) {
        throw new Error(`Failed to fetch package data (HTTP ${res.status})`);
      }

      const json = (await res.json()) as { result: Record<string, unknown> };
      const { compilePackageBlob } = await import("@/lib/design-package/compiler");
      const result = await compilePackageBlob(
        json.result as unknown as Parameters<typeof compilePackageBlob>[0],
        selectedTypes,
      );

      const objectUrl = URL.createObjectURL(result.blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = result.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(objectUrl);

      setState("complete");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
      setState("error");
    }
  }, [pkg.workflowId, selectedTypes]);

  const statusClass =
    pkg.status === "COMPLETE"
      ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
      : pkg.status === "FAILED"
        ? "bg-red-500/20 text-red-300 border-red-500/40"
        : "bg-amber-500/20 text-amber-300 border-amber-500/40";

  const createdAt = new Date(pkg.createdAt * 1000).toISOString().slice(0, 19).replace("T", " ");

  return (
    <div className="max-w-3xl mx-auto p-6 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-slate-100">Design Package</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
          <span
            className={`px-2 py-0.5 rounded border text-xs font-medium ${statusClass}`}
          >
            {pkg.status}
          </span>
          <span>·</span>
          <span>
            {pkg.docCountGenerated}/{pkg.docCountExpected} documents
          </span>
          <span>·</span>
          <span>Created {createdAt} UTC</span>
        </div>
        {pkg.errorMessage ? (
          <p className="text-sm text-red-400">{pkg.errorMessage}</p>
        ) : null}
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-slate-300">Items</h2>
        {items.length === 0 ? (
          <p className="text-sm text-slate-500">No items generated yet.</p>
        ) : (
          <ul className="divide-y divide-slate-700/60 rounded-lg border border-slate-700/60 bg-slate-800/40">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between px-3 py-2 text-sm"
              >
                <div className="flex flex-col">
                  <span className="text-slate-200">
                    {DOC_TYPE_LABELS[item.doc_type] ?? item.doc_type}
                  </span>
                  <span className="text-xs text-slate-500">{item.doc_type}</span>
                </div>
                <span className="text-xs text-slate-400">{item.generation_status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={runDownloadPipeline}
          disabled={state === "loading"}
          className="px-4 py-2 rounded-lg text-sm font-medium bg-cyan-600 text-white hover:bg-cyan-500 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {state === "loading" ? "Downloading..." : "Download"}
        </button>
        <button
          onClick={runDownloadPipeline}
          disabled={state === "loading"}
          className="px-4 py-2 rounded-lg text-sm font-medium bg-slate-700 text-slate-200 border border-slate-600 hover:border-cyan-500/50 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Refresh
        </button>
        {waived && state !== "payment_required" ? (
          <p className="text-xs text-slate-400">No charge on this site</p>
        ) : null}
      </div>

      {state === "payment_required" && payment ? (
        waived ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 space-y-2">
            <p role="alert" className="text-sm text-amber-300">
              {error || "Design package requires payment"}
            </p>
          </div>
        ) : (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 space-y-2">
            <p className="text-sm text-amber-300">Design package requires payment.</p>
            <p className="text-xs text-slate-400">
              {payment.creditsAvailable} credit
              {payment.creditsAvailable === 1 ? "" : "s"} available /{" "}
              {payment.creditCost} needed
            </p>
            <a
              href="/credits"
              className="inline-block px-3 py-1.5 rounded-md text-sm font-medium bg-emerald-600 text-white hover:bg-emerald-500"
            >
              Buy Credits
            </a>
          </div>
        )
      ) : null}

      {state === "error" ? (
        <p className="text-sm text-red-400">{error}</p>
      ) : null}
    </div>
  );
}
