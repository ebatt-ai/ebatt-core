"use client";

/**
 * PackageDownloadButton — Dropdown button for downloading document packages
 * from the document register. Supports single doc, selected docs, and full project.
 *
 * EBATT-029D Sprint 4.
 */
import React, { useState, useRef, useEffect } from "react";

interface PackageDownloadButtonProps {
  projectId: string;
  selectedDocIds: string[];
}

type DownloadState = "idle" | "downloading" | "error";

export default function PackageDownloadButton({
  projectId,
  selectedDocIds,
}: PackageDownloadButtonProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DownloadState>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent): void {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  async function downloadBlob(url: string, filename: string): Promise<void> {
    setState("downloading");
    setErrorMsg(null);
    setOpen(false);
    try {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      setState("idle");
    } catch (err) {
      setState("error");
      setErrorMsg(err instanceof Error ? err.message : "Download failed");
    }
  }

  async function downloadFullProject(): Promise<void> {
    setState("downloading");
    setErrorMsg(null);
    setOpen(false);
    try {
      const res = await fetch("/api/v1/packages/closeout", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `project-${projectId.slice(0, 8)}-package.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      setState("idle");
    } catch (err) {
      setState("error");
      setErrorMsg(err instanceof Error ? err.message : "Download failed");
    }
  }

  const hasSelection = selectedDocIds.length > 0;
  const isSingle = selectedDocIds.length === 1;

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setOpen(!open)}
        disabled={state === "downloading"}
        className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-700 text-white hover:bg-emerald-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {state === "downloading" ? "Downloading..." : "Download Package"}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1 w-56 bg-slate-800 border border-slate-600 rounded-lg shadow-lg z-20">
          <button
            onClick={() =>
              downloadBlob(
                `/api/v1/packages/download?docId=${selectedDocIds[0]}&projectId=${projectId}`,
                `document-${selectedDocIds[0]?.slice(0, 8)}.pdf`,
              )
            }
            disabled={!isSingle}
            className="w-full text-left px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 rounded-t-lg disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Download Single Document
            {isSingle && <span className="ml-1 text-slate-400">(1)</span>}
          </button>
          <button
            onClick={() =>
              downloadBlob(
                `/api/v1/packages/download?docIds=${selectedDocIds.join(",")}&projectId=${projectId}`,
                `documents-${selectedDocIds.length}.zip`,
              )
            }
            disabled={!hasSelection}
            className="w-full text-left px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Download Selected
            {hasSelection && (
              <span className="ml-1 text-slate-400">({selectedDocIds.length})</span>
            )}
          </button>
          <button
            onClick={downloadFullProject}
            className="w-full text-left px-3 py-2 text-xs text-slate-200 hover:bg-slate-700 rounded-b-lg"
          >
            Full Project Package
          </button>
        </div>
      )}

      {state === "error" && errorMsg && (
        <div className="absolute right-0 top-full mt-1 w-56 bg-red-900/80 border border-red-600/40 rounded-lg p-2 text-xs text-red-200 z-20">
          {errorMsg}
          <button
            onClick={() => { setState("idle"); setErrorMsg(null); }}
            className="ml-2 underline"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
