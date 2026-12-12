"use client";

/**
 * RevisionHistoryPanel — Expandable version history for a document.
 * Fetches GET /api/v1/doc-register/[docId]?projectId=X when expanded.
 *
 * EBATT-029D Sprint 1.
 */
import React, { useState, useEffect, useCallback, useRef } from "react";
import DocStatusBadge from "./DocStatusBadge";
import type { DocVersionDisplay } from "./types";
import type { DocStatus } from "@/lib/doc-register/types";

interface RevisionHistoryPanelProps {
  docId: string;
  projectId: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function CopyHashButton({ sha256 }: { sha256: string }): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(sha256);
      setCopied(true);
      // Re-click within the 1.5s window: clear the pending reset so the
      // label doesn't flicker, then schedule a fresh one.
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable — silent */
    }
  }, [sha256]);

  // Clear any pending reset timer on unmount to avoid a state update on an
  // unmounted component.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="text-cyan-400 hover:text-cyan-300 text-[10px]"
      data-testid="copy-hash-btn"
    >
      {copied ? "Copied ✓" : "Copy full hash"}
    </button>
  );
}

export default function RevisionHistoryPanel({
  docId,
  projectId,
}: RevisionHistoryPanelProps): React.ReactElement {
  const [versions, setVersions] = useState<DocVersionDisplay[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function fetchVersions(): Promise<void> {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/v1/doc-register/${docId}?projectId=${encodeURIComponent(projectId)}`,
          { credentials: "include", cache: "no-store" },
        );
        if (!res.ok) {
          const errData = await res.json().catch(() => null);
          throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
        }
        const data = await res.json();
        if (!cancelled) {
          setVersions(data.result?.versions ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load versions");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchVersions();
    return () => { cancelled = true; };
  }, [docId, projectId]);

  if (loading) {
    return (
      <div className="py-3 px-4 text-xs text-slate-400">
        Loading revision history...
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-3 px-4 text-xs text-red-400">
        {error}
      </div>
    );
  }

  if (versions.length === 0) {
    return (
      <div className="py-3 px-4 text-xs text-slate-500">
        No versions recorded yet.
      </div>
    );
  }

  return (
    <div className="py-3 px-4 space-y-2">
      <p className="text-xs font-medium text-slate-400 mb-2">
        Revision History ({versions.length} version{versions.length !== 1 ? "s" : ""})
      </p>
      {versions.map((v) => (
        <div
          key={v.id}
          className="flex items-start justify-between rounded border border-slate-700 bg-slate-800/30 px-3 py-2 text-xs"
        >
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-mono text-slate-300">Rev {v.revNumber}</span>
              <DocStatusBadge status={v.status as DocStatus} />
              {v.sealedExternally === 1 && (
                <span
                  data-testid="sealed-label"
                  className="text-[10px] font-medium text-blue-400"
                >
                  Sealed externally
                </span>
              )}
            </div>
            {v.changeReason && (
              <p className="text-slate-500">{v.changeReason}</p>
            )}
            <p className="text-slate-600">
              {v.filename} ({formatBytes(v.fileSizeBytes)})
            </p>
            {v.sha256 && (
              <div className="flex items-center gap-2" data-testid="integrity-hash-row">
                <span className="text-slate-500 text-[10px]">SHA-256:</span>
                <span className="font-mono text-slate-400 text-[10px]">
                  {v.sha256.slice(0, 12)}…
                </span>
                <CopyHashButton sha256={v.sha256} />
              </div>
            )}
          </div>
          <div className="text-right space-y-1 shrink-0 ml-3">
            <p className="text-slate-500">{formatDate(v.createdAt)}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
