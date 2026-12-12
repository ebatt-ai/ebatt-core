"use client";

/**
 * UploadDocumentModal — Two-step upload: create doc entry then upload file.
 *
 * Step 1: POST /api/v1/doc-register (create doc)
 * Step 2: POST /api/v1/doc-register/[docId]/upload (upload file via FormData)
 *
 * EBATT-029D Sprint 2.
 */
import React, { useState } from "react";
import { DOC_TYPES_V2, DOC_TYPE_V2_LABELS, type DocTypeV2 } from "@/lib/doc-register/types";

const CHANGE_CATEGORIES = [
  "DESIGN_CHANGE", "REVIEWER_COMMENT", "SUPPLIER_CLARIFICATION",
  "ERROR_CORRECTION", "SCOPE_CHANGE", "REGULATORY_UPDATE",
] as const;

interface UploadDocumentModalProps {
  projectId: string;
  onClose: () => void;
  onSuccess: () => void;
  /** Pre-selects the DocType dropdown (EBATT-337: per-slot Upload). Optional —
   *  existing callers keep the prior "FLOOR" default. */
  defaultDocType?: DocTypeV2;
}

export default function UploadDocumentModal({
  projectId,
  onClose,
  onSuccess,
  defaultDocType,
}: UploadDocumentModalProps): React.ReactElement {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<DocTypeV2>(defaultDocType ?? "FLOOR");
  const [changeReason, setChangeReason] = useState("");
  const [changeCategory, setChangeCategory] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!file || !title.trim()) return;

    setSubmitting(true);
    setError(null);

    try {
      // Step 1: Create doc entry
      const createRes = await fetch("/api/v1/doc-register", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, title: title.trim(), docType }),
      });

      if (!createRes.ok) {
        const errData = await createRes.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Create failed (${createRes.status})`);
      }

      const createData = await createRes.json();
      const docId = createData.result?.document?.id;
      if (!docId) {
        throw new Error("Document created but no ID returned");
      }

      // Step 2: Upload file
      const formData = new FormData();
      formData.append("file", file);
      formData.append("projectId", projectId);
      if (changeReason.trim()) {
        formData.append("changeReason", changeReason.trim());
      }
      if (changeCategory) {
        formData.append("changeCategory", changeCategory);
      }

      const uploadRes = await fetch(`/api/v1/doc-register/${docId}/upload`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });

      if (!uploadRes.ok) {
        const errData = await uploadRes.json().catch(() => null);
        throw new Error(
          errData?.error?.message ??
          `Document created but file upload failed (${uploadRes.status}). You can retry from the revision history.`
        );
      }

      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold text-white mb-4">Upload Document</h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
              placeholder="e.g. Battery Sizing Calculation"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Document Type</label>
            <select
              value={docType}
              onChange={(e) => setDocType(e.target.value as DocTypeV2)}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
            >
              {DOC_TYPES_V2.map((t) => (
                <option key={t} value={t}>{DOC_TYPE_V2_LABELS[t]}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">File *</label>
            <input
              type="file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              required
              className="w-full text-sm text-slate-300 file:mr-3 file:px-3 file:py-1.5 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-slate-700 file:text-slate-200 hover:file:bg-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Change Reason</label>
            <textarea
              value={changeReason}
              onChange={(e) => setChangeReason(e.target.value)}
              rows={2}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none resize-none"
              placeholder="Optional reason for this revision"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Change Category</label>
            <select
              value={changeCategory}
              onChange={(e) => setChangeCategory(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
            >
              <option value="">-- None --</option>
              {CHANGE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c.replace(/_/g, " ")}</option>
              ))}
            </select>
          </div>

          {error && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-red-300 text-xs">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-sm rounded-md bg-slate-700 text-slate-300 hover:bg-slate-600 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !file || !title.trim()}
              className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? "Uploading..." : "Upload"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
