"use client";

/**
 * ProjectLibraryClient — /projects page body.
 * Tabbed list (Active / Archived), rename, archive, restore.
 * Fetches via useProjectContext().listProjects. Archives via direct
 * PATCH /api/v1/projects/[id] to avoid coupling row actions to the
 * provider's active-project state.
 * EBATT-212 Sprint 1.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useProjectContext } from "@/hooks/useProjectContext";
import type { ProjectContextSummary } from "@/lib/project-context/types";
import ProjectLibraryRow from "@/components/project-library/LegacyProjectLibraryRow";

type Tab = "active" | "archived";

const LIST_LIMIT = 100;

async function patchProject(
  id: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const res = await fetch(`/api/v1/projects/${id}`, {
    method: "PATCH",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return res.ok;
}

export default function LegacyProjectLibraryClient(): React.ReactElement {
  const { project: activeProject, listProjects, archiveActive } =
    useProjectContext();
  const [tab, setTab] = useState<Tab>("active");
  // EBATT-280 S2: align to the shipped Cosmic all-rows pattern — load once with
  // includeArchived:true and derive both tabs' rows, so both counts stay live
  // and update independently when a row is archived/restored (no refetch).
  const [allRows, setAllRows] = useState<ProjectContextSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listProjects({
        includeArchived: true,
        limit: LIST_LIMIT,
      });
      setAllRows(rows);
    } catch {
      setError("Failed to load projects");
      setAllRows([]);
    } finally {
      setLoading(false);
    }
  }, [listProjects]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeRows = allRows.filter((r) => r.archivedAt === null);
  const archivedRows = allRows.filter((r) => r.archivedAt !== null);
  const items = tab === "archived" ? archivedRows : activeRows;

  const handleArchive = async (row: ProjectContextSummary): Promise<void> => {
    const previous = allRows;
    // Flip archivedAt in place (optimistic) instead of dropping the row, so
    // Active(N) decrements and Archived(M) increments without a refetch.
    setAllRows((rows) =>
      rows.map((r) =>
        r.id === row.id ? { ...r, archivedAt: new Date().toISOString() } : r,
      ),
    );
    if (activeProject && row.id === activeProject.id) {
      try {
        await archiveActive();
      } catch {
        setAllRows(previous);
        setError("Failed to archive project");
      }
      return;
    }
    const ok = await patchProject(row.id, {
      archivedAt: new Date().toISOString(),
    });
    if (!ok) {
      setAllRows(previous);
      setError("Failed to archive project");
    }
  };

  const handleRestore = async (row: ProjectContextSummary): Promise<void> => {
    const previous = allRows;
    setAllRows((rows) =>
      rows.map((r) => (r.id === row.id ? { ...r, archivedAt: null } : r)),
    );
    const ok = await patchProject(row.id, { archivedAt: null });
    if (!ok) {
      setAllRows(previous);
      setError("Failed to restore project");
    }
  };

  const handleRenameSubmit = async (
    row: ProjectContextSummary,
    next: string,
  ): Promise<void> => {
    const previous = allRows;
    setAllRows((rows) =>
      rows.map((r) => (r.id === row.id ? { ...r, name: next } : r)),
    );
    setRenamingId(null);
    const ok = await patchProject(row.id, { name: next });
    if (!ok) {
      setAllRows(previous);
      setError("Failed to rename project");
    }
  };

  const tabBtn = (t: Tab, label: string): React.ReactElement => (
    <button
      type="button"
      onClick={() => setTab(t)}
      data-testid={`tab-${t}`}
      aria-pressed={tab === t}
      className={`rounded-t border-b-2 px-4 py-2 text-sm ${
        tab === t
          ? "border-cyan-600 font-semibold text-slate-900"
          : "border-transparent text-slate-500 hover:text-slate-800"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900">Projects</h1>
        <Link
          href="/projects/new"
          className="rounded bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700"
        >
          + New project
        </Link>
      </div>

      <div className="mb-4 flex gap-2 border-b border-slate-200">
        {tabBtn("active", `Active (${activeRows.length})`)}
        {tabBtn("archived", `Archived (${archivedRows.length})`)}
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {loading && (
        <p className="text-sm text-slate-500">Loading projects…</p>
      )}

      {!loading && !error && items.length === 0 && tab === "active" && (
        <div className="flex flex-col items-center gap-3 rounded border border-dashed border-slate-300 px-4 py-12 text-center">
          <p className="text-sm text-slate-600">
            You haven&apos;t started any projects yet.
          </p>
          <Link
            href="/projects/new"
            className="rounded bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700"
          >
            Start your first project →
          </Link>
        </div>
      )}

      {!loading && !error && items.length === 0 && tab === "archived" && (
        <p className="text-sm text-slate-500">No archived projects.</p>
      )}

      {!loading && items.length > 0 && (
        <ul className="rounded border border-slate-200 bg-white">
          {items.map((row) => (
            <ProjectLibraryRow
              key={row.id}
              row={row}
              renaming={renamingId === row.id}
              onStartRename={() => setRenamingId(row.id)}
              onSubmitRename={(next) => void handleRenameSubmit(row, next)}
              onCancelRename={() => setRenamingId(null)}
              onArchive={() => void handleArchive(row)}
              onRestore={() => void handleRestore(row)}
            />
          ))}
        </ul>
      )}

    </div>
  );
}
