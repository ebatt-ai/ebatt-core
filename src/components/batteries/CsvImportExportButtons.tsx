"use client";

import React, { useState, useRef, useCallback, useEffect } from "react";
import { Upload, FileDown, Loader2 } from "lucide-react";
import {
  deriveImportFeedback,
  getImportErrorMessage,
  type ImportFeedback,
  type ImportOutcome,
} from "./import-feedback";

// Re-exported for src/__tests__/csv-import-export-buttons.test.ts (A5) and existing callers.
export { deriveImportFeedback, getImportErrorMessage };

/** One selectable import/export target (e.g. Batteries, Discharge rates). */
export interface CsvImportType {
  label: string;
  importUrl: string;
  exportUrl: string;
  /** Fallback download name when the server sends no Content-Disposition. */
  exportFallbackFilename?: string;
  /** Noun used in HTTP-level error copy ("Admin access required to import X"). */
  errorNoun?: string;
}

interface CsvImportExportButtonsProps {
  onImportSuccess?: () => void;
  importUrl?: string;
  exportUrl?: string;
  exportFallbackFilename?: string;
  importErrorNoun?: string;
  /**
   * When supplied (2+ entries), renders an import-type selector. #947: the
   * discharge-rates endpoint had shipped with NO caller anywhere in the app, so
   * a discharge CSV could only ever be uploaded as `?type=batteries` — which
   * failed on missing headers and was reported as a success.
   */
  importTypes?: CsvImportType[];
}

const IMPORT_URL = "/api/v1/batteries/import?type=batteries";
const EXPORT_URL = "/api/v1/batteries/export?type=batteries";
const FEEDBACK_TIMEOUT_MS = 5000;
/** Extract filename from Content-Disposition header, with fallback. */
export function parseExportFilename(
  header: string | null,
  fallback = "batteries-export.csv",
): string {
  if (!header) return fallback;
  const match = header.match(/filename="?([^";\s]+)"?/);
  return match?.[1] ?? fallback;
}

const OUTCOME_CLASS: Record<ImportOutcome, string> = {
  success: "text-green-400",
  partial: "text-amber-400",
  failure: "text-red-400",
};

export function CsvImportExportButtons({
  onImportSuccess,
  importUrl = IMPORT_URL,
  exportUrl = EXPORT_URL,
  exportFallbackFilename = "batteries-export.csv",
  importErrorNoun = "battery",
  importTypes,
}: CsvImportExportButtonsProps): React.ReactElement {
  const [importLoading, setImportLoading] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null);
  const [typeIndex, setTypeIndex] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hasTypes = !!importTypes && importTypes.length > 1;
  const active = hasTypes ? importTypes![typeIndex] : undefined;
  const activeImportUrl = active?.importUrl ?? importUrl;
  const activeExportUrl = active?.exportUrl ?? exportUrl;
  const activeFallbackFilename =
    active?.exportFallbackFilename ?? exportFallbackFilename;
  const activeErrorNoun = active?.errorNoun ?? importErrorNoun;

  useEffect(() => {
    // #947: a message carrying failure reasons must not vanish while the
    // operator is still reading it. Only a clean success auto-clears.
    // EBATT-704: a review_status notice must stay while the admin reads it.
    if (!feedback || feedback.outcome !== "success" || feedback.notice) return;
    const timer = setTimeout(() => setFeedback(null), FEEDBACK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const handleImportCsv = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      setImportLoading(true);
      setFeedback(null);

      try {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(activeImportUrl, {
          method: "POST",
          body: formData,
          credentials: "include",
        });

        let body: unknown = undefined;
        try {
          body = await res.json();
        } catch {
          // Non-JSON body (proxy error page, empty 502): deriveImportFeedback
          // falls back to the status-based copy.
        }

        const next = deriveImportFeedback(
          res.ok,
          res.status,
          body,
          activeErrorNoun,
        );
        setFeedback(next);
        // Only refresh the table when rows actually changed.
        if (next.outcome !== "failure") onImportSuccess?.();
      } catch {
        setFeedback({
          outcome: "failure",
          message: "Network error during import",
          reasons: [],
          extraReasonCount: 0,
          notice: null,
        });
      } finally {
        setImportLoading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [onImportSuccess, activeImportUrl, activeErrorNoun],
  );

  const handleExportCsv = useCallback(async () => {
    setExportLoading(true);
    try {
      const res = await fetch(activeExportUrl, { credentials: "include" });
      if (!res.ok) {
        setFeedback({
          outcome: "failure",
          message: "Export failed",
          reasons: [],
          extraReasonCount: 0,
          notice: null,
        });
        return;
      }

      const filename = parseExportFilename(
        res.headers.get("Content-Disposition"),
        activeFallbackFilename,
      );
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      setFeedback({
        outcome: "failure",
        message: "Network error during export",
        reasons: [],
        extraReasonCount: 0,
        notice: null,
      });
    } finally {
      setExportLoading(false);
    }
  }, [activeExportUrl, activeFallbackFilename]);

  const btnClass =
    "flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800/50 border border-slate-600/50 rounded-xl hover:border-cyan-500/50 hover:text-cyan-300 transition-all disabled:opacity-50 disabled:cursor-not-allowed";

  return (
    <div className="mt-4">
      <div className="flex gap-3 items-center flex-wrap">
        {hasTypes && (
          <label className="flex items-center gap-2 text-sm text-slate-400">
            <span>Import type</span>
            <select
              aria-label="Import type"
              value={String(typeIndex)}
              onChange={(ev) => setTypeIndex(Number(ev.target.value))}
              className="px-3 py-2 text-sm text-slate-200 bg-slate-800/50 border border-slate-600/50 rounded-xl focus:border-cyan-500/50 focus:outline-none"
            >
              {importTypes!.map((t, i) => (
                <option key={t.label} value={String(i)}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <input
          type="file"
          ref={fileInputRef}
          accept=".csv"
          className="hidden"
          onChange={handleImportCsv}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={importLoading}
          className={btnClass}
        >
          {importLoading ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Upload size={14} />
          )}
          Import CSV
        </button>
        <button
          onClick={handleExportCsv}
          disabled={exportLoading}
          className={btnClass}
        >
          {exportLoading ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <FileDown size={14} />
          )}
          Export CSV
        </button>
      </div>
      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className={`mt-2 text-xs ${OUTCOME_CLASS[feedback.outcome]}`}
        >
          <p>{feedback.message}</p>
          {feedback.notice && (
            <p data-testid="import-review-status-notice" className="mt-1">{feedback.notice}</p>
          )}
          {feedback.reasons.length > 0 && (
            <ul className="mt-1 space-y-0.5 list-disc list-inside">
              {feedback.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
          {feedback.extraReasonCount > 0 && (
            <p className="mt-1">…and {feedback.extraReasonCount} more.</p>
          )}
        </div>
      )}
    </div>
  );
}
