"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useProjectContext } from "@/hooks/useProjectContext";
import type { ProjectContextSummary } from "@/lib/project-context/types";
import CosmicProjectLibraryRow from "@/components/project-library/CosmicProjectLibraryRow";
import { Kicker } from "@/components/ui/Kicker";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, Tab as TabPrimitive } from "@/components/ui/Tabs";
import { useToast } from "@/components/ui/ToastProvider";
import { StatStrip } from "@/components/project-library/StatStrip";
import { EmptyState } from "@/components/shared/EmptyState";

type TabId = "active" | "archived";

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

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export default function CosmicProjectLibraryClient(): React.ReactElement {
  const { project: activeProject, listProjects, archiveActive } =
    useProjectContext();
  const toast = useToast();
  const [tab, setTab] = useState<TabId>("active");
  const [allRows, setAllRows] = useState<ProjectContextSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const rows = await listProjects({
        includeArchived: true,
        limit: LIST_LIMIT,
      });
      setAllRows(rows);
    } catch {
      toast.fault("Failed to load projects");
      setAllRows([]);
    } finally {
      setLoading(false);
    }
  }, [listProjects, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeRows = allRows.filter((r) => r.archivedAt === null);
  const archivedRows = allRows.filter((r) => r.archivedAt !== null);
  const visibleRows = tab === "archived" ? archivedRows : activeRows;

  const activeCount = activeRows.length;
  // submittedCount: no explicit "submitted" concept in data layer; default to 0
  // Surfaced as unresolved issue U1 in handoff for reviewer escalation.
  const submittedCount = 0;
  const avgStage =
    allRows.length > 0
      ? round1(allRows.reduce((sum, r) => sum + r.stage, 0) / allRows.length)
      : 0;
  const openQuotesCount = null; // OQ-3: openQuoteCount absent — em-dash fallback per spec §10.0

  const handleArchive = async (row: ProjectContextSummary): Promise<void> => {
    const previous = allRows;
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
        toast.fault("Failed to archive project");
      }
      return;
    }
    const ok = await patchProject(row.id, {
      archivedAt: new Date().toISOString(),
    });
    if (!ok) {
      setAllRows(previous);
      toast.fault("Failed to archive project");
    }
  };

  const handleRestore = async (row: ProjectContextSummary): Promise<void> => {
    const previous = allRows;
    setAllRows((rows) =>
      rows.map((r) =>
        r.id === row.id ? { ...r, archivedAt: null } : r,
      ),
    );
    const ok = await patchProject(row.id, { archivedAt: null });
    if (!ok) {
      setAllRows(previous);
      toast.fault("Failed to restore project");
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
      toast.fault("Failed to rename project");
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <Kicker color="rim">Projects</Kicker>
          <h1 className="mt-1 text-2xl font-display text-ink">
            Project Library
          </h1>
        </div>
        <Link href="/projects/new">
          <Button variant="primary" size="md">+ New project</Button>
        </Link>
      </div>

      <StatStrip
        activeCount={activeCount}
        submittedCount={submittedCount}
        avgStage={avgStage}
        openQuotesCount={openQuotesCount}
      />

      <Tabs
        value={tab}
        onChange={(next) => setTab(next as TabId)}
        aria-label="Project filter"
      >
        <TabPrimitive id="active" testId="tab-active">
          Active ({activeRows.length})
        </TabPrimitive>
        <TabPrimitive id="archived" testId="tab-archived">
          Archived ({archivedRows.length})
        </TabPrimitive>
      </Tabs>

      {loading && (
        <div aria-busy="true" className="mt-4 space-y-2">
          <span className="sr-only" aria-live="polite">Loading projects…</span>
          <Skeleton width="100%" height="48px" />
          <Skeleton width="100%" height="48px" />
          <Skeleton width="100%" height="48px" />
        </div>
      )}

      {!loading && visibleRows.length > 0 && (
        <ul className="mt-4 rounded border border-rim-hair">
          {visibleRows.map((row) => (
            <CosmicProjectLibraryRow
              key={row.id}
              row={row}
              isActive={activeProject?.id === row.id}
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

      {!loading && visibleRows.length === 0 && (
        <div className="mt-4">
          <EmptyState
            headline={
              tab === "archived"
                ? "No archived projects."
                : "You haven't started any projects yet."
            }
            cta={
              tab === "active"
                ? { label: "Start your first project →", href: "/projects/new" }
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
