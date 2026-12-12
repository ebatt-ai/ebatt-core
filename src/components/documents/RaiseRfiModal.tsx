"use client";

/**
 * RaiseRfiModal — Creates an RFI optionally linked to a document.
 *
 * POSTs to /api/v1/rfis. If a linked document is selected, resolves its
 * latest versionId for the link.
 *
 * EBATT-029D Sprint 2.
 */
import React, { useState } from "react";
import type { DocRegisterDisplayEntry } from "./types";

interface RaiseRfiModalProps {
  projectId: string;
  userId: string;
  documents: DocRegisterDisplayEntry[];
  onClose: () => void;
  onSuccess: () => void;
}

export default function RaiseRfiModal({
  projectId,
  userId,
  documents,
  onClose,
  onSuccess,
}: RaiseRfiModalProps): React.ReactElement {
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [linkedDocId, setLinkedDocId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resolveVersionId(docId: string): Promise<string> {
    const res = await fetch(
      `/api/v1/doc-register/${docId}?projectId=${encodeURIComponent(projectId)}`,
      { credentials: "include", cache: "no-store" },
    );
    if (!res.ok) {
      throw new Error("Failed to resolve document version");
    }
    const data = await res.json();
    const versions = data.result?.versions ?? [];
    if (versions.length === 0) {
      throw new Error("Linked document has no versions");
    }
    return versions[0].id;
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!title.trim() || !question.trim()) return;

    setSubmitting(true);
    setError(null);

    try {
      // Build links if a document is selected
      let links: { versionId: string; linkType: string }[] | undefined;
      if (linkedDocId) {
        const versionId = await resolveVersionId(linkedDocId);
        links = [{ versionId, linkType: "REFERENCE" }];
      }

      // Build due date as unix timestamp
      let dueAt: number | undefined;
      if (dueDate) {
        const ts = Math.floor(new Date(dueDate).getTime() / 1000);
        if (ts > 0) dueAt = ts;
      }

      const res = await fetch("/api/v1/rfis", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          title: title.trim(),
          raisedByPartyId: userId,
          createdBy: userId,
          dueAt,
          links,
          initialMessage: question.trim(),
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `RFI creation failed (${res.status})`);
      }

      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create RFI");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold text-white mb-4">Raise RFI</h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
              placeholder="e.g. Clarification on battery capacity spec"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Question *</label>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              required
              rows={4}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none resize-none"
              placeholder="Describe what needs clarification..."
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Linked Document</label>
            <select
              value={linkedDocId}
              onChange={(e) => setLinkedDocId(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
            >
              <option value="">-- None --</option>
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.docNumber} — {doc.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Due Date</label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
            />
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
              disabled={submitting || !title.trim() || !question.trim()}
              className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? "Creating..." : "Raise RFI"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
