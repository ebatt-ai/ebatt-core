"use client";

/**
 * IssueTransmittalModal — Creates a transmittal for selected documents.
 *
 * Resolves docIds → versionIds by fetching each doc's detail,
 * then POSTs to /api/v1/transmittals.
 *
 * EBATT-029D Sprint 2.
 */
import React, { useState } from "react";
import type { PurposeCode, RequiredAction } from "@/lib/comms/types";

const PURPOSE_CODES: { value: PurposeCode; label: string }[] = [
  { value: "IFI", label: "Issued for Information" },
  { value: "IFR", label: "Issued for Review" },
  { value: "IFA", label: "Issued for Approval" },
  { value: "IFC", label: "Issued for Construction" },
  { value: "AS_BUILT", label: "As-Built" },
];

const REQUIRED_ACTIONS: RequiredAction[] = ["REVIEW", "APPROVE", "INFORMATION", "QUOTATION"];

interface IssueTransmittalModalProps {
  projectId: string;
  selectedDocIds: string[];
  userId: string;
  onClose: () => void;
  onSuccess: () => void;
}

interface ResolvedItem {
  docId: string;
  versionId: string;
  requiredAction: RequiredAction;
}

export default function IssueTransmittalModal({
  projectId,
  selectedDocIds,
  userId,
  onClose,
  onSuccess,
}: IssueTransmittalModalProps): React.ReactElement {
  const [subject, setSubject] = useState("");
  const [purposeCode, setPurposeCode] = useState<PurposeCode>("IFR");
  const [requiredAction, setRequiredAction] = useState<RequiredAction>("REVIEW");
  const [recipientPartyId, setRecipientPartyId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  async function resolveVersionIds(): Promise<ResolvedItem[]> {
    const items: ResolvedItem[] = [];
    for (const docId of selectedDocIds) {
      const res = await fetch(
        `/api/v1/doc-register/${docId}?projectId=${encodeURIComponent(projectId)}`,
        { credentials: "include", cache: "no-store" },
      );
      if (!res.ok) {
        throw new Error(`Failed to resolve version for document ${docId}`);
      }
      const data = await res.json();
      const versions = data.result?.versions ?? [];
      if (versions.length === 0) {
        throw new Error(`Document ${docId} has no versions — upload a file first`);
      }
      // Latest version is first (sorted by rev_number DESC)
      items.push({
        docId,
        versionId: versions[0].id,
        requiredAction,
      });
    }
    return items;
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!subject.trim() || !recipientPartyId.trim()) return;

    setSubmitting(true);
    setError(null);

    try {
      // Resolve doc IDs to version IDs
      const items = await resolveVersionIds();

      // Create transmittal
      const res = await fetch("/api/v1/transmittals", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          subject: subject.trim(),
          purposeCode,
          issuedBy: userId,
          items: items.map((i) => ({
            versionId: i.versionId,
            requiredAction: i.requiredAction,
          })),
          recipients: [
            { partyId: recipientPartyId.trim(), deliveryMethod: "PORTAL" },
          ],
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Transmittal creation failed (${res.status})`);
      }

      const data = await res.json();
      setResult(data.result?.transmittalId ?? "Created");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create transmittal");
    } finally {
      setSubmitting(false);
    }
  }

  if (result) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
        <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
          <h2 className="text-lg font-semibold text-white mb-3">Transmittal Issued</h2>
          <p className="text-sm text-slate-300 mb-4">
            Transmittal created successfully.
          </p>
          <p className="text-xs text-slate-400 mb-4 font-mono">{result}</p>
          <div className="flex justify-end">
            <button
              onClick={() => { onSuccess(); onClose(); }}
              className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div className="bg-slate-900 border border-slate-700 rounded-lg p-6 w-full max-w-md mx-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold text-white mb-4">Issue Transmittal</h2>

        <div className="mb-4 rounded-md bg-slate-800/50 border border-slate-700 p-3">
          <p className="text-xs text-slate-400 mb-1">{selectedDocIds.length} document(s) selected</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Subject *</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
              placeholder="e.g. Battery sizing docs for review"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Purpose Code</label>
            <select
              value={purposeCode}
              onChange={(e) => setPurposeCode(e.target.value as PurposeCode)}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
            >
              {PURPOSE_CODES.map((pc) => (
                <option key={pc.value} value={pc.value}>{pc.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Required Action (all items)</label>
            <select
              value={requiredAction}
              onChange={(e) => setRequiredAction(e.target.value as RequiredAction)}
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
            >
              {REQUIRED_ACTIONS.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Recipient Party ID *</label>
            <input
              type="text"
              value={recipientPartyId}
              onChange={(e) => setRecipientPartyId(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-md bg-slate-800 border border-slate-600 text-slate-200 text-sm focus:border-blue-500 focus:outline-none"
              placeholder="Enter manufacturer or party UUID"
            />
            <p className="text-xs text-slate-500 mt-1">
              Enter the UUID of the party to receive this transmittal.
            </p>
          </div>

          <p data-testid="issuer-identity-notice" className="text-xs text-slate-400">
            The recipient will see your name and company.
          </p>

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
              disabled={submitting || !subject.trim() || !recipientPartyId.trim()}
              className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {submitting ? "Issuing..." : "Issue Transmittal"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
