"use client";

/**
 * Vendor supporting-document attachments (EBATT-334 Sprint 3).
 *
 * Presentational picker + upload helper for the vendor response flow. The parent
 * (`ManufacturerResponseForm`) owns the attachment rows and fires the uploads
 * AFTER the money-path `/respond` call succeeds — see `uploadVendorAttachments`.
 *
 * The authoritative validator is the shipped Sprint-2 route
 * (`POST /api/v1/manufacturer/rfqs/[id]/documents`): it enforces auth, the
 * vendor→RFQ match, a 415 content-type allowlist (PDF / Word / Excel only), the
 * 50 MB cap, and filename sanitization. This component does NOT re-implement that
 * validation — it only sets an advisory `accept` hint and surfaces the route's
 * per-file error message honestly (claim↔effect parity: a failed upload must not
 * be reported as "attached").
 */
import React from "react";
import type { VendorUploadDocType } from "@/lib/quotes/vendor-documents";

/**
 * Vendor-friendly labels for the curated upload categories (spec §5 Sprint 3).
 * `value` is annotated as `VendorUploadDocType`, so a typo is a compile error —
 * the picker cannot drift from the canonical `VENDOR_UPLOAD_DOC_TYPES` list.
 */
export const VENDOR_DOC_CATEGORIES: readonly {
  value: VendorUploadDocType;
  label: string;
}[] = [
  { value: "VENDOR_CALC_IEEE485", label: "IEEE 485 calculation" },
  { value: "VENDOR_CALC_H2", label: "H₂ venting calculation" },
  { value: "SDS", label: "Safety Data Sheet (MSDS)" },
  { value: "CERT485", label: "IEEE 485 certificate" },
  { value: "CERT50272", label: "EN 50272-2 certificate" },
  { value: "VENDOR_CLARIFICATION", label: "Spec sheet or other" },
];

/**
 * `accept` attribute matching the Sprint-2 allowlist. Advisory only — browsers
 * do not enforce `accept`, and the route stays authoritative — but it steers the
 * native file picker toward the accepted formats.
 */
export const ACCEPTED_UPLOAD_ACCEPT =
  ".pdf,.xlsx,.docx,.xls,.doc," +
  "application/pdf," +
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet," +
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document," +
  "application/vnd.ms-excel," +
  "application/msword";

export type VendorAttachment = {
  /** Client-generated stable key for React + row removal. */
  id: string;
  category: VendorUploadDocType;
  file: File | null;
};

// jsdom (test env) historically lacks crypto.randomUUID; fall back to a sequence.
// The id is used only for React keys / row removal, never asserted.
let rowSequence = 0;
function newAttachmentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  rowSequence += 1;
  return `attachment-${rowSequence}`;
}

interface Props {
  value: VendorAttachment[];
  onChange: (next: VendorAttachment[]) => void;
  disabled?: boolean;
}

/**
 * Presentational attachments section. Renders one `{category, file}` row per
 * queued attachment plus an "Add document" control. No network access — it only
 * calls `onChange`; the parent fires the uploads via `uploadVendorAttachments`.
 */
export function VendorDocumentAttachments({
  value,
  onChange,
  disabled,
}: Props): React.ReactElement {
  function addRow(): void {
    onChange([
      ...value,
      { id: newAttachmentId(), category: VENDOR_DOC_CATEGORIES[0].value, file: null },
    ]);
  }

  function removeRow(id: string): void {
    onChange(value.filter((row) => row.id !== id));
  }

  function setCategory(id: string, category: VendorUploadDocType): void {
    onChange(value.map((row) => (row.id === id ? { ...row, category } : row)));
  }

  function setFile(id: string, file: File | null): void {
    onChange(value.map((row) => (row.id === id ? { ...row, file } : row)));
  }

  return (
    <div className="rounded border border-slate-700 bg-slate-900/40 p-3 space-y-3">
      <div>
        <p className="text-sm font-medium text-slate-300">Supporting documents (optional)</p>
        <p className="text-xs text-slate-500">PDF, Word, or Excel, up to 50 MB each.</p>
      </div>

      {value.map((row) => (
        <div key={row.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
          <label className="block">
            <span className="text-xs text-slate-400 mb-1 block">Category</span>
            <select
              value={row.category}
              onChange={(e) => setCategory(row.id, e.target.value as VendorUploadDocType)}
              disabled={disabled}
              className="w-full rounded border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm text-white focus:border-blue-500 focus:outline-none"
            >
              {VENDOR_DOC_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>{cat.label}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs text-slate-400 mb-1 block">File</span>
            <input
              type="file"
              accept={ACCEPTED_UPLOAD_ACCEPT}
              onChange={(e) => setFile(row.id, e.target.files?.[0] ?? null)}
              disabled={disabled}
              className="w-full text-xs text-slate-400 file:mr-2 file:rounded file:border-0 file:bg-slate-700 file:px-2 file:py-1 file:text-slate-200"
            />
          </label>
          <button
            type="button"
            onClick={() => removeRow(row.id)}
            disabled={disabled}
            className="text-xs text-slate-500 hover:text-red-400 py-1.5 disabled:opacity-50"
          >
            Remove
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={addRow}
        disabled={disabled}
        className="text-sm text-blue-400 hover:text-blue-300 disabled:opacity-50"
      >
        + Add document
      </button>
    </div>
  );
}

/**
 * POST each queued attachment (one request per file) to the Sprint-2 documents
 * route. Called by the parent AFTER `/respond` succeeds. Non-fatal: a failed
 * upload is caught per-file and returned as a warning string — the loop never
 * throws, so one bad file cannot undo the already-accepted response.
 *
 * @returns per-file warning strings (empty array on full success).
 */
export async function uploadVendorAttachments(
  rfqId: string,
  attachments: VendorAttachment[],
): Promise<string[]> {
  const warnings: string[] = [];
  for (const attachment of attachments) {
    const file = attachment.file;
    if (!file) continue;
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("docCategory", attachment.category);
      const res = await fetch(`/api/v1/manufacturer/rfqs/${rfqId}/documents`, {
        method: "POST",
        credentials: "include",
        body,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        const detail = errData?.error?.message ?? `upload failed (${res.status})`;
        warnings.push(`${file.name}: ${detail}`);
      }
    } catch {
      warnings.push(`${file.name}: network error — not attached`);
    }
  }
  return warnings;
}
