"use client";

/**
 * DocumentsCard (EBATT-214 Sprint 4).
 *
 * Renders documents for a project between PackagesIndexCard and QuotesCard
 * on /projects/[id]. Each row is a <button role="row"> that opens a slide-in
 * drawer mounting the existing <RevisionHistoryPanel> via createPortal.
 *
 * Accessibility (NFR-a11y-1, -2):
 *   - Table uses role="grid" with column headers.
 *   - Drawer uses role="dialog", aria-modal="true", and aria-labelledby
 *     pointing at the drawer heading.
 *   - Escape closes the drawer and restores focus to the triggering row.
 *   - Focus-trap cycles Tab inside the drawer.
 *   - DocStatusBadge conveys status via text + colour (not colour-only).
 *
 * Tenancy (NFR-sec-3): server pre-fetches documents via
 * getDocumentsByProjectForCard scoped on (tenant_id, project_id). The card
 * never issues unscoped fetches.
 *
 * EBATT-219 Sprint 2 (FR-housekeep-2): the per-row JSX, the drawer portal, and
 * the module-level filter/format helpers were extracted to DocumentsCardRow.tsx
 * (DocumentRow), DocumentsCardDrawer.tsx, and documentsCardHelpers.ts to bring
 * this file under the 300-line gate. Pure refactor — no behaviour change.
 *
 * EBATT-547 Sprint 6: Regenerate re-renders the Pro PDF (render-regenerated-pdf.ts) and is shown only for doc types it can render (canRegenerateDocType).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import UploadDocumentModal from "@/components/documents/UploadDocumentModal";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";
import { PackageUpgradeButton } from "@/components/packages/PackageUpgradeButton";
import DocumentsCardFilterPills, {
  type DocumentsFilter,
} from "@/components/projects/DocumentsCardFilterPills";
import { DocumentRow } from "@/components/projects/DocumentsCardRow";
import { DocumentsCardDrawer } from "@/components/projects/DocumentsCardDrawer";
import {
  FILTER_GROUPS,
  readPersistedFilter,
  sessionStorageKeyFor,
} from "@/components/projects/documentsCardHelpers";
import { EmptyState } from "@/components/shared/EmptyState";
import { useToast } from "@/components/ui/ToastProvider";
import {
  canRegenerateDocType,
  renderRegeneratedPdfBase64,
} from "@/lib/packages/render-regenerated-pdf";

interface Props {
  projectId: string;
  documents: DocumentsCardRow[];
  /** EBATT-215 Sprint 6: non-AI upgrade entry point. Optional for backward compat. */
  upgradableCount?: number;
  regenerationWindow?: { within: boolean; daysRemaining: number };
  creditsRemaining?: number;
}

const MAX_VISIBLE = 50;

export default function DocumentsCard({
  projectId,
  documents,
  upgradableCount = 0,
  regenerationWindow = { within: false, daysRemaining: 0 },
  creditsRemaining = 0,
}: Props): React.ReactElement {
  const router = useRouter();
  const toast = useToast();
  const [openDocId, setOpenDocId] = useState<string | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const [pendingRegen, setPendingRegen] = useState<Set<string>>(new Set());
  // EBATT-224 Sprint 4: filter defaults to 'all' on first render to keep SSR
  // output deterministic, then hydrates from sessionStorage post-mount.
  const [filter, setFilter] = useState<DocumentsFilter>("all");
  const filterHydrated = useRef(false);

  useEffect(() => {
    setFilter(readPersistedFilter(projectId));
    filterHydrated.current = true;
  }, [projectId]);

  useEffect(() => {
    // Skip the pre-hydration write so we don't clobber a saved value with the
    // initial 'all' default before the read effect above has run.
    if (!filterHydrated.current) return;
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(sessionStorageKeyFor(projectId), filter);
    } catch {
      // ignore — quota/private mode
    }
  }, [projectId, filter]);

  const canRegenerate =
    regenerationWindow.within && regenerationWindow.daysRemaining > 0;

  const handleRegenerate = useCallback(
    async (row: DocumentsCardRow, e: React.MouseEvent) => {
      e.stopPropagation();
      setPendingRegen((prev) => new Set(prev).add(row.id));
      try {
        const body = JSON.stringify({
          docRegisterId: row.id,
          pdfBase64: await renderRegeneratedPdfBase64(row, projectId),
        });
        const res = await fetch(
          `/api/v1/doc-register/${encodeURIComponent(row.id)}/regenerate`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body,
          },
        );
        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          throw new Error(
            errJson.error?.message ?? `Regenerate failed (${res.status})`,
          );
        }
        const json = (await res.json().catch(() => ({}))) as {
          result?: { revisionLetter?: string };
        };
        toast.ok(
          `Regenerated ${row.docNumber}`,
          json.result?.revisionLetter
            ? `Saved as Rev ${json.result.revisionLetter}.`
            : undefined,
        );
        router.refresh();
      } catch (err) {
        toast.fault("Regenerate failed", err instanceof Error ? err.message : "Regenerate failed");
      } finally {
        setPendingRegen((prev) => {
          const next = new Set(prev);
          next.delete(row.id);
          return next;
        });
      }
    },
    [projectId, router, toast],
  );

  const closeDrawer = useCallback(() => {
    const returnFocusTo = openDocId ? triggerRefs.current[openDocId] : null;
    setOpenDocId(null);
    requestAnimationFrame(() => returnFocusTo?.focus());
  }, [openDocId]);

  // Escape closes drawer
  useEffect(() => {
    if (!openDocId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeDrawer();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openDocId, closeDrawer]);

  // Focus-trap inside drawer
  useEffect(() => {
    if (!openDocId || !drawerRef.current) return;
    const root = drawerRef.current;
    const firstFocusable = root.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    firstFocusable?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Tab") return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  }, [openDocId]);

  const filteredDocuments = useMemo(() => {
    if (filter === "all") return documents;
    const allowed = FILTER_GROUPS[filter];
    return documents.filter((d) => allowed.includes(d.docType));
  }, [documents, filter]);

  const visible = filteredDocuments.slice(0, MAX_VISIBLE);

  return (
    <section
      data-testid="documents-card"
      className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
    >
      <header className="flex items-baseline justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-medium text-slate-200">Documents</h2>
        <div className="flex items-center gap-2">
          <PackageUpgradeButton
            projectId={projectId}
            upgradableCount={upgradableCount}
            creditsRemaining={creditsRemaining}
          />
          <button
            type="button"
            onClick={() => setIsUploadOpen(true)}
            className="text-xs px-2 py-1 rounded border border-cyan-500/40 text-cyan-300 hover:bg-cyan-600/20"
          >
            + Upload
          </button>
        </div>
      </header>
      {documents.length > 0 && (
        <DocumentsCardFilterPills value={filter} onChange={setFilter} />
      )}

      {documents.length === 0 ? (
        <EmptyState
          headline="No documents yet — saved work from calculators and AI tools appears here."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          headline="No documents match this filter."
        />
      ) : (
        <div
          role="grid"
          aria-label="Project documents"
          className="divide-y divide-slate-700/60"
        >
          <div
            role="row"
            className="grid grid-cols-[1fr_auto_auto_auto] gap-3 px-2 py-1 text-[11px] font-medium text-slate-500"
          >
            <span role="columnheader">Document</span>
            <span role="columnheader">Rev</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Updated</span>
          </div>
          {visible.map((row) => (
            <DocumentRow
              key={row.id}
              doc={row}
              isExpanded={openDocId === row.id}
              onOpen={setOpenDocId}
              registerRef={(docId, el) => {
                triggerRefs.current[docId] = el;
              }}
              showRegenerate={
                canRegenerate &&
                row.currentStatus === "S3" &&
                canRegenerateDocType(row.docType)
              }
              isPending={pendingRegen.has(row.id)}
              daysRemaining={regenerationWindow.daysRemaining}
              onRegenerate={handleRegenerate}
            />
          ))}
        </div>
      )}

      <DocumentsCardDrawer
        openDocId={openDocId}
        projectId={projectId}
        onClose={closeDrawer}
        drawerRef={drawerRef}
      />

      {isUploadOpen && (
        <UploadDocumentModal
          projectId={projectId}
          onClose={() => setIsUploadOpen(false)}
          onSuccess={() => {
            setIsUploadOpen(false);
            router.refresh();
          }}
        />
      )}
    </section>
  );
}
