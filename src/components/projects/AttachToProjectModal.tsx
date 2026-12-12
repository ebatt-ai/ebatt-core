/**
 * AttachToProjectModal (EBATT-328 Sprint 2).
 *
 * The one shared "pick or create a project" modal every save surface opens
 * when no project is active. Lists recent projects (≤5) via
 * `listProjects({ limit: 50 })`, narrows them with a client-side name filter
 * (the GET /api/v1/projects route has no server-side search param), and
 * delegates project creation to the existing `ProjectCreateModal`.
 *
 * Selecting or creating a project activates the provider on it and resolves
 * `onAttached(projectId)` so the caller can run its pending save. Built on the
 * shared `Modal` shell (focus-trap / ESC / portal).
 *
 * EBATT-604: one dialog at a time. The create form replaces the picker and is portalled to document.body.
 * EBATT-616: with `confirmReplace`, a picked project that holds a saved layout asks before `pick()`.
 */
"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Modal } from "@/components/ui/Modal";
import ProjectCreateModal from "@/components/projects/ProjectCreateModal";
import { useProjectContext } from "@/hooks/useProjectContext";
import type { ProjectContextSummary } from "@/lib/project-context/types";

export interface AttachToProjectModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * Resolves with the chosen/created project id after the provider has been
   * activated on it. Caller runs its pending save against this id.
   */
  onAttached: (projectId: string) => void | Promise<void>;
  /**
   * EBATT-616: the caller's save replaces the picked project's saved layout. When true,
   * picking an existing project that holds one asks first. Default false (attach only).
   */
  confirmReplace?: boolean;
}

/** Number of recent projects shown when no filter is applied. */
const RECENT_LIMIT = 5;
/** Page size fetched once per open for client-side filtering. */
const FETCH_LIMIT = 50;

/** EBATT-616: the inline confirmation's question. */
const replaceQuestion = (name: string): string =>
  `${name} already has a saved layout — replace it with the design on screen?`;

/**
 * EBATT-616: true only when GET /api/v1/projects/{id} answers success with a non-empty
 * `cabinetPlacements`. The list rows (ProjectContextSummary) carry no placements, so this
 * is one GET per pick. A failed check answers false and the pick proceeds as before.
 */
async function hasSavedLayout(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/v1/projects/${encodeURIComponent(id)}`, {
      credentials: "include",
      cache: "no-store",
    });
    const json = (await res.json()) as {
      success?: boolean;
      result?: { project?: { cabinetPlacements?: unknown } };
    };
    const placements = json.success === true ? json.result?.project?.cabinetPlacements : undefined;
    return Array.isArray(placements) && placements.length > 0;
  } catch {
    return false; // non-JSON body or a thrown request
  }
}

export function AttachToProjectModal({
  open,
  onClose,
  onAttached,
  confirmReplace = false,
}: AttachToProjectModalProps): React.ReactElement {
  const { listProjects, activate } = useProjectContext();
  const [rows, setRows] = useState<ProjectContextSummary[]>([]);
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  // EBATT-616: the row asking to replace a saved layout, and the check that may open it.
  const [asking, setAsking] = useState<ProjectContextSummary | null>(null);
  const checkSeq = useRef(0); // bumped on close/unmount and per check: a late answer never picks
  const askedRowRef = useRef<HTMLButtonElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  // Fetch a wide page once per open; reset transient state on close.
  useEffect(() => {
    if (!open) {
      setFilter("");
      setCreating(false);
      setAsking(null);
      return;
    }
    let cancelled = false;
    listProjects({ limit: FETCH_LIMIT })
      .then((r) => {
        if (!cancelled) setRows(r);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, listProjects]);

  useEffect(() => () => { checkSeq.current += 1; }, [open]);
  useEffect(() => {
    if (asking) cancelRef.current?.focus(); // the least destructive choice
  }, [asking]);

  const q = filter.trim().toLowerCase();
  const shown = q
    ? rows.filter((p) => p.name.toLowerCase().includes(q))
    : rows.slice(0, RECENT_LIMIT);
  // EBATT-604: the filter is the only text box, and users type a NEW name into it.
  const noMatch = q !== "" && shown.length === 0;

  async function pick(id: string): Promise<void> {
    await activate(id); // provider now holds this project
    await onAttached(id); // caller runs the pending save
    onClose();
  }

  // EBATT-616: with a save armed, an existing project holding a layout asks before pick().
  async function choose(p: ProjectContextSummary, rowBtn: HTMLButtonElement): Promise<void> {
    if (!confirmReplace) return pick(p.id);
    setAsking(null);
    checkSeq.current += 1;
    const seq = checkSeq.current;
    askedRowRef.current = rowBtn;
    const replaces = await hasSavedLayout(p.id);
    if (seq !== checkSeq.current) return; // closed, or a newer pick, while checking
    if (replaces) setAsking(p);
    else await pick(p.id);
  }

  function cancelAsk(): void {
    setAsking(null);
    askedRowRef.current?.focus();
  }

  // EBATT-616: leaving the row (filter typed, create form opened) drops any check in flight.
  function abandonAsk(): void {
    checkSeq.current += 1;
    setAsking(null);
  }

  return (
    <>
      {/* EBATT-604: exactly one dialog. The picker unmounts while the create form is up. */}
      <Modal open={open && !creating} onClose={onClose} title="Save to a project">
        {rows.length === 0 ? (
          <div className="space-y-4" data-testid="attach-empty">
            <p className="text-sm text-slate-400">
              No projects yet — create one.
            </p>
            <button
              type="button"
              data-testid="attach-new-project"
              onClick={() => setCreating(true)}
              className="inline-flex items-center rounded-md bg-emerald-600/90 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600"
            >
              New project
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <input
              type="text"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                abandonAsk();
              }}
              placeholder="Filter projects…"
              aria-label="Filter projects by name"
              data-testid="attach-filter"
              className="w-full rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />

            <ul
              className="max-h-64 space-y-1 overflow-y-auto"
              data-testid="attach-project-list"
            >
              {shown.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    data-testid="attach-project-row"
                    onClick={(e) => void choose(p, e.currentTarget)}
                    className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm text-slate-200 hover:bg-slate-800"
                  >
                    <span className="truncate">{p.name}</span>
                    {p.projectCode ? (
                      <span className="shrink-0 font-mono text-xs text-slate-500">
                        {p.projectCode}
                      </span>
                    ) : null}
                  </button>
                  {asking?.id === p.id ? (
                    <div
                      role="group"
                      aria-labelledby="attach-replace-question"
                      data-testid="attach-replace-confirm"
                      onKeyDown={(e) => {
                        if (e.key !== "Escape") return;
                        e.stopPropagation(); // Modal's window listener would close the dialog
                        cancelAsk();
                      }}
                      className="mx-3 mb-2 mt-1 space-y-2 rounded-md border border-amber-500/40 bg-slate-800/60 p-3"
                    >
                      <p id="attach-replace-question" className="text-sm text-amber-200">
                        {replaceQuestion(p.name)}
                      </p>
                      <div className="flex justify-end gap-2">
                        <button type="button" ref={cancelRef} data-testid="attach-replace-cancel" onClick={cancelAsk}
                          className="rounded-md px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-700">
                          Cancel
                        </button>
                        <button type="button" data-testid="attach-replace-ok" onClick={() => void pick(p.id)}
                          className="rounded-md bg-amber-600/90 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-600">
                          Replace
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            {/* EBATT-616: mounted before its text changes, so screen readers announce the question. */}
            <p className="sr-only" aria-live="polite" data-testid="attach-replace-live">
              {asking ? replaceQuestion(asking.name) : ""}
            </p>

            {noMatch ? (
              <button
                type="button"
                data-testid="attach-create-from-filter"
                onClick={() => setCreating(true)}
                className="block w-full truncate rounded-md border border-emerald-600/60 px-3 py-2 text-left text-sm text-emerald-300 hover:bg-slate-800"
              >
                Create project &quot;{filter.trim()}&quot;
              </button>
            ) : null}

            <div className="flex justify-end border-t border-slate-700 pt-3">
              <button
                type="button"
                data-testid="attach-new-project"
                onClick={() => {
                  abandonAsk();
                  setCreating(true);
                }}
                className="inline-flex items-center rounded-md bg-emerald-600/90 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-600"
              >
                New project
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* EBATT-604: portalled like Modal. Inline, it painted beneath the picker's portal
          (both z-50), and inside a backdrop-blur ancestor (H2's Plate) a fixed overlay
          is sized to that ancestor, not the viewport. */}
      {creating && typeof document !== "undefined"
        ? createPortal(
            <ProjectCreateModal
              open={open}
              initialName={filter.trim()}
              onClose={() => setCreating(false)}
              onCreated={(id) => {
                setCreating(false);
                void pick(id);
              }}
            />,
            document.body,
          )
        : null}
    </>
  );
}
