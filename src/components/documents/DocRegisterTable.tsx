"use client";

/**
 * DocRegisterTable — Filterable document register table with status tabs,
 * checkbox selection, action toolbar, and expandable revision history.
 *
 * Fetches GET /api/v1/doc-register?projectId=X.
 *
 * EBATT-029D Sprint 1 (table) + Sprint 2 (toolbar + modals).
 */
import React, { useState, useEffect, useCallback } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import DocStatusBadge from "./DocStatusBadge";
import RevisionHistoryPanel from "./RevisionHistoryPanel";
import DocRegisterToolbar from "./DocRegisterToolbar";
import UploadDocumentModal from "./UploadDocumentModal";
import IssueTransmittalModal from "./IssueTransmittalModal";
import RaiseRfiModal from "./RaiseRfiModal";
import type { DocRegisterDisplayEntry } from "./types";
import { DOC_STATUS_FILTERS } from "./types";

interface DocRegisterTableProps {
  projectId: string;
  userId?: string;
}

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function DocRegisterTable({
  projectId,
  userId,
}: DocRegisterTableProps): React.ReactElement {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const activeFilter = searchParams.get("docStatus") ?? "all";
  const [documents, setDocuments] = useState<DocRegisterDisplayEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);

  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set());
  const [showUpload, setShowUpload] = useState(false);
  const [showTransmittal, setShowTransmittal] = useState(false);
  const [showRfi, setShowRfi] = useState(false);

  const fetchDocuments = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/doc-register?projectId=${encodeURIComponent(projectId)}`,
        { credentials: "include", cache: "no-store" },
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }
      const data = await res.json();
      setDocuments(data.result?.documents ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  function handleFilterChange(value: string): void {
    const params = new URLSearchParams(searchParams.toString());
    if (value === "all") {
      params.delete("docStatus");
    } else {
      params.set("docStatus", value);
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  function toggleExpand(docId: string): void {
    setExpandedDocId((prev) => (prev === docId ? null : docId));
  }

  function toggleSelect(docId: string): void {
    setSelectedDocIds((prev) => {
      const next = new Set(prev);
      if (next.has(docId)) {
        next.delete(docId);
      } else {
        next.add(docId);
      }
      return next;
    });
  }

  function toggleSelectAll(): void {
    if (selectedDocIds.size === filteredDocuments.length) {
      setSelectedDocIds(new Set());
    } else {
      setSelectedDocIds(new Set(filteredDocuments.map((d) => d.id)));
    }
  }

  function handleModalSuccess(): void {
    setSelectedDocIds(new Set());
    fetchDocuments();
  }

  const filteredDocuments =
    activeFilter === "all"
      ? documents
      : documents.filter((d) => d.currentStatus === activeFilter);

  const allSelected = filteredDocuments.length > 0 && selectedDocIds.size === filteredDocuments.length;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-slate-400 text-sm">Loading documents...</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-red-300 text-sm">
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <DocRegisterToolbar
        selectedCount={selectedDocIds.size}
        selectedDocIds={Array.from(selectedDocIds)}
        projectId={projectId}
        hasUserId={Boolean(userId)}
        onUpload={() => setShowUpload(true)}
        onTransmittal={() => setShowTransmittal(true)}
        onRfi={() => setShowRfi(true)}
      />

      {/* Status filter tabs */}
      <div className="flex flex-wrap gap-1">
        {DOC_STATUS_FILTERS.map((f) => {
          const isActive = activeFilter === f.value;
          const count =
            f.value === "all"
              ? documents.length
              : documents.filter((d) => d.currentStatus === f.value).length;
          return (
            <button
              key={f.value}
              onClick={() => handleFilterChange(f.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                isActive
                  ? "bg-blue-600 text-white"
                  : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-300"
              }`}
            >
              {f.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Table */}
      {filteredDocuments.length === 0 ? (
        <div className="rounded-lg border border-slate-700 bg-slate-800/30 p-8 text-center">
          <p className="text-slate-500 text-sm">
            {documents.length === 0
              ? "No documents in this project yet."
              : "No documents match the selected filter."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-700">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 bg-slate-800/50 text-left text-slate-400">
                <th className="py-2.5 px-2 w-8">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-600 bg-slate-800 text-blue-500"
                  />
                </th>
                <th className="py-2.5 px-3 font-medium">Doc #</th>
                <th className="py-2.5 px-3 font-medium">Title</th>
                <th className="py-2.5 px-3 font-medium">Type</th>
                <th className="py-2.5 px-3 font-medium text-center">Rev</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Updated</th>
              </tr>
            </thead>
            <tbody>
              {filteredDocuments.map((doc) => (
                <React.Fragment key={doc.id}>
                  <tr
                    className={`border-b border-slate-700/50 cursor-pointer transition-colors ${
                      expandedDocId === doc.id
                        ? "bg-slate-800/80"
                        : "hover:bg-slate-800/40"
                    }`}
                  >
                    <td className="py-2.5 px-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedDocIds.has(doc.id)}
                        onChange={() => toggleSelect(doc.id)}
                        className="rounded border-slate-600 bg-slate-800 text-blue-500"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-300 text-xs" onClick={() => toggleExpand(doc.id)}>
                      {doc.docNumber}
                    </td>
                    <td className="py-2.5 px-3 text-slate-200 max-w-[250px] truncate" onClick={() => toggleExpand(doc.id)}>
                      {doc.title}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 text-xs" onClick={() => toggleExpand(doc.id)}>
                      {doc.docType}
                    </td>
                    <td className="py-2.5 px-3 text-slate-400 text-center" onClick={() => toggleExpand(doc.id)}>
                      {doc.currentRev}
                    </td>
                    <td className="py-2.5 px-3" onClick={() => toggleExpand(doc.id)}>
                      <DocStatusBadge status={doc.currentStatus} />
                    </td>
                    <td className="py-2.5 px-3 text-slate-500 text-xs text-right" onClick={() => toggleExpand(doc.id)}>
                      {formatDate(doc.updatedAt)}
                    </td>
                  </tr>
                  {expandedDocId === doc.id && (
                    <tr>
                      <td colSpan={7} className="bg-slate-900/50 border-b border-slate-700/50">
                        <RevisionHistoryPanel docId={doc.id} projectId={projectId} />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Modals */}
      {showUpload && (
        <UploadDocumentModal
          projectId={projectId}
          onClose={() => setShowUpload(false)}
          onSuccess={handleModalSuccess}
        />
      )}
      {showTransmittal && (
        <IssueTransmittalModal
          projectId={projectId}
          selectedDocIds={Array.from(selectedDocIds)}
          userId={userId ?? ""}
          onClose={() => setShowTransmittal(false)}
          onSuccess={handleModalSuccess}
        />
      )}
      {showRfi && (
        <RaiseRfiModal
          projectId={projectId}
          userId={userId ?? ""}
          documents={documents}
          onClose={() => setShowRfi(false)}
          onSuccess={handleModalSuccess}
        />
      )}
    </div>
  );
}
