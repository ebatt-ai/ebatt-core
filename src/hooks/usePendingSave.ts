/**
 * usePendingSave (EBATT-328 Sprint 1).
 *
 * Orchestrates the "save-ish action with no active project → attach → run the
 * pending save" flow. Standardises the branch every save surface (IEEE 485, H2,
 * battery shortlist, Design Studio) needs so each surface's wiring stays a few
 * lines: if a project is active, run the caller's save action immediately
 * against `project.id`; otherwise stash the action and open the attach modal,
 * then run it once the modal resolves with a project id.
 *
 * Headless — no rendering. Pairs with SaveChip (the affordance) and
 * AttachToProjectModal (the picker, Sprint 2). Imports ONLY `useActiveProject`
 * (null-safe active-project read); the full `useProjectContext` is not used
 * here.
 */
"use client";

import { useCallback, useRef, useState } from "react";
import { useActiveProject } from "@/hooks/useProjectContext";

/** A caller-supplied save action, parameterised by the resolved project id. */
export type PendingSaveAction = (projectId: string) => Promise<void> | void;

export interface UsePendingSaveReturn {
  /** True when the attach modal should be open. */
  attachOpen: boolean;
  /**
   * If a project is active, runs `action(project.id)` immediately.
   * Otherwise stores `action` and opens the attach modal.
   */
  requestSave: (action: PendingSaveAction) => void;
  /** Called by AttachToProjectModal.onAttached — runs the stored action. */
  resolveAttach: (projectId: string) => Promise<void>;
  /** Dismiss the modal, discarding the pending action. */
  cancelAttach: () => void;
}

export function usePendingSave(): UsePendingSaveReturn {
  const project = useActiveProject();
  const [attachOpen, setAttachOpen] = useState(false);
  const pendingRef = useRef<PendingSaveAction | null>(null);

  const requestSave = useCallback(
    (action: PendingSaveAction) => {
      if (project) {
        void action(project.id);
        return;
      }
      pendingRef.current = action;
      setAttachOpen(true);
    },
    [project],
  );

  const resolveAttach = useCallback(async (projectId: string) => {
    setAttachOpen(false);
    const action = pendingRef.current;
    pendingRef.current = null;
    if (action) await action(projectId);
  }, []);

  const cancelAttach = useCallback(() => {
    pendingRef.current = null;
    setAttachOpen(false);
  }, []);

  return { attachOpen, requestSave, resolveAttach, cancelAttach };
}
