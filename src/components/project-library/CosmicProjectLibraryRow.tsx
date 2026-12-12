"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { ProjectContextSummary } from "@/lib/project-context/types";
import { StageMeter } from "@/components/ui/StageMeter";
import { Button } from "@/components/ui/Button";
import { useRowNavigationPending } from "./useRowNavigationPending";

export interface CosmicProjectLibraryRowProps {
  row: ProjectContextSummary;
  isActive: boolean;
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

export default function CosmicProjectLibraryRow({
  row,
  isActive,
  renaming,
  onStartRename,
  onSubmitRename,
  onCancelRename,
  onArchive,
  onRestore,
}: CosmicProjectLibraryRowProps): React.ReactElement {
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

  const className = [
    "flex flex-col gap-1 border-b border-rim-hair px-3 py-3 text-sm",
    "md:grid md:grid-cols-[90px_1fr_180px_140px_80px_110px_160px] md:items-center md:gap-3",
    isActive
      ? "border-l-4 border-rim bg-gradient-to-r from-rim/8 via-transparent to-transparent"
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      data-testid="project-library-row"
      aria-current={isActive ? "page" : undefined}
      aria-busy={pending || undefined}
      className={className}
    >
      {/* Column 1 — CODE */}
      <div className="flex items-center gap-1">
        {row.projectCode ? (
          <span
            data-testid="project-row-code"
            className="rounded border border-rim-hair bg-surface-raised px-1.5 py-0.5 font-mono text-[11px] text-ink-2"
          >
            {row.projectCode}
          </span>
        ) : (
          <span className="text-xs text-ink-3">—</span>
        )}
        {row.isDraft && (
          <span
            data-testid="draft-badge"
            className="rounded border border-rim-hair px-1.5 py-0.5 text-[11px] text-ink-2"
          >
            Draft
          </span>
        )}
      </div>

      {/* Column 2 — PROJECT */}
      <div>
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
              className="w-full rounded border border-rim-hair-low bg-surface-raised px-2 py-1 text-sm text-ink"
            />
            {error && (
              <p role="alert" className="mt-1 text-xs text-fault">
                {error}
              </p>
            )}
          </div>
        ) : (
          <Link
            href={`/projects/${row.id}`}
            className="font-medium text-ink hover:text-rim"
            {...linkProps}
          >
            {row.name}
          </Link>
        )}
      </div>

      {/* Column 3 — APPLICATION */}
      <span className="text-xs text-ink-3">{row.application ?? "—"}</span>

      {/* Column 4 — STAGE */}
      <div className="w-[100px]">
        <StageMeter stage={row.stage} total={10} />
      </div>

      {/* Column 5 — QUOTES (OQ-3 em-dash fallback) */}
      <span className="text-xs text-ink-3">—</span>

      {/* Column 6 — UPDATED */}
      <span className="text-xs text-ink-3">{formatRelative(row.updatedAt)}</span>

      {/* Column 7 — STATUS / ACTIONS */}
      <div className="flex flex-wrap gap-1.5">
        {!renaming && !archived && (
          <>
            <Link href={`/projects/${row.id}`} {...linkProps}>
              <Button variant="ghost" size="sm">
                {pending ? "Opening…" : "Open"}
              </Button>
            </Link>
            <Button variant="ghost" size="sm" onClick={onStartRename}>
              Rename
            </Button>
            <Button variant="ghost" size="sm" onClick={onArchive}>
              Archive
            </Button>
          </>
        )}
        {!renaming && archived && (
          <Button variant="ghost" size="sm" onClick={onRestore}>
            Restore
          </Button>
        )}
        {renaming && (
          <>
            <Button variant="primary" size="sm" onClick={submit}>
              Save
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancelRename}>
              Cancel
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
