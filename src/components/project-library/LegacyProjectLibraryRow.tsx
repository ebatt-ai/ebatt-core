"use client";

/**
 * ProjectLibraryRow — single row for ProjectLibraryClient.
 * Displays name (or rename input), application, stage, updatedAt,
 * and action buttons. No provider coupling; callbacks only.
 * EBATT-212 Sprint 1.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ProjectContextSummary } from "@/lib/project-context/types";
import { useRowNavigationPending } from "./useRowNavigationPending";

export interface ProjectLibraryRowProps {
  row: ProjectContextSummary;
  renaming: boolean;
  onStartRename: () => void;
  onSubmitRename: (next: string) => void;
  onCancelRename: () => void;
  onArchive: () => void;
  onRestore: () => void;
}

function formatRelative(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return iso;
  }
}

export default function ProjectLibraryRow({
  row,
  renaming,
  onStartRename,
  onSubmitRename,
  onCancelRename,
  onArchive,
  onRestore,
}: ProjectLibraryRowProps): React.ReactElement {
  const [draft, setDraft] = useState(row.name);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { pending, linkProps } = useRowNavigationPending();

  useEffect(() => {
    if (renaming) {
      setDraft(row.name);
      setError(null);
      inputRef.current?.focus();
    }
  }, [renaming, row.name]);

  const archived = row.archivedAt !== null;

  const submit = (): void => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) {
      setError("Name is required");
      return;
    }
    if (trimmed.length > 200) {
      setError("Name must be 200 characters or fewer");
      return;
    }
    onSubmitRename(trimmed);
  };

  return (
    <li
      data-testid="project-library-row"
      aria-busy={pending || undefined}
      className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-3 py-3 text-sm"
    >
      <div className="min-w-[180px] flex-1">
        {renaming ? (
          <div>
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submit();
                else if (e.key === "Escape") onCancelRename();
              }}
              className="w-full rounded border border-slate-400 px-2 py-1 text-sm"
            />
            {error && (
              <p role="alert" className="mt-1 text-xs text-red-600">
                {error}
              </p>
            )}
          </div>
        ) : (
          <Link
            href={`/projects/${row.id}`}
            className="font-medium text-slate-900 hover:text-cyan-700"
            {...linkProps}
          >
            {row.name}
          </Link>
        )}
      </div>
      {row.projectCode && (
        <span
          data-testid="project-row-code"
          className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700"
        >
          {row.projectCode}
        </span>
      )}
      {row.isDraft && (
        <span
          data-testid="draft-badge"
          className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700"
        >
          Draft
        </span>
      )}
      <span className="text-xs text-slate-500">
        {row.application ?? "—"}
      </span>
      <span className="text-xs text-slate-500">Stage {row.stage} / 10</span>
      <span className="text-xs text-slate-400">
        {formatRelative(row.updatedAt)}
      </span>
      <div className="flex gap-2">
        {!renaming && !archived && (
          <>
            <Link
              href={`/projects/${row.id}`}
              className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
              {...linkProps}
            >
              {pending ? "Opening…" : "Open"}
            </Link>
            <button
              type="button"
              onClick={onStartRename}
              className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
            >
              Rename
            </button>
            <button
              type="button"
              onClick={onArchive}
              className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
            >
              Archive
            </button>
          </>
        )}
        {!renaming && archived && (
          <button
            type="button"
            onClick={onRestore}
            className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
          >
            Restore
          </button>
        )}
        {renaming && (
          <>
            <button
              type="button"
              onClick={submit}
              className="rounded border border-cyan-600 bg-cyan-600 px-2 py-1 text-xs text-white hover:bg-cyan-700"
            >
              Save
            </button>
            <button
              type="button"
              onClick={onCancelRename}
              className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </li>
  );
}
