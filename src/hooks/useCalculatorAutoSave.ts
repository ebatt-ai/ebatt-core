/**
 * useCalculatorAutoSave — shared save-wiring for calculator DRAFT/Pro PDFs.
 *
 * Wraps the Sprint-3 `useSaveToProject` primitive with the branching logic
 * required by EBATT-214 Sprint 5 (IEEE 485) and Sprint 6 (H2 venting):
 *   - DRAFT branch: save with status='S0'.
 *   - Pro branch:   save with status='S3', isProUpgrade=true,
 *                   parentDocRegisterId seeded from the prior draft.
 *   - No-project:   skip save, surface an info banner.
 *   - Save failure: surface an error banner (caller still performs local
 *                   download in parallel).
 *   - Pro without prior draft: surface a warning banner, skip save.
 *
 * Returns saved-state accessors so the calculator can thread
 * `revisionLetter` / `docNumber` / `savedAt` / `status` into the PDF
 * template props AFTER the save completes.
 */
'use client';

import { useCallback, useRef, useState } from 'react';
import { useActiveProject } from '@/hooks/useProjectContext';
import { useSaveToProject } from '@/hooks/useSaveToProject';
import type { DocType, DocStatus } from '@/lib/doc-register/types';

export type SaveBannerKind = 'info' | 'error';

export interface SaveBanner {
  kind: SaveBannerKind;
  text: string;
}

export interface SavedState {
  docRegisterId: string;
  docVersionId: string;
  revisionLetter: string;
  docNumber: string;
  savedAt: string;
  status: DocStatus;
}

export interface UseCalculatorAutoSaveOptions {
  docType: DocType;
}

export interface UseCalculatorAutoSaveReturn {
  /**
   * Attempt to save a DRAFT (S0) revision. Returns the save result or null.
   *
   * `projectIdOverride` lets a caller persist against a just-attached project
   * whose id it holds explicitly (e.g. the id an attach modal just resolved),
   * bypassing this hook's `useActiveProject`-bound closure — which is still
   * `null` in the same tick the attach resolves, before React re-renders.
   * Omit it for the normal active-project save (EBATT-328 Sprint 3 R1).
   */
  saveDraft: (pdfBlob: Blob, projectIdOverride?: string) => Promise<SavedState | null>;
  /** Attempt to save a Pro (S3) upgrade on top of the prior draft. */
  saveProUpgrade: (pdfBlob: Blob) => Promise<SavedState | null>;
  /** Latest saved state (persists across calls in the same session). */
  saved: SavedState | null;
  /** Transient user-visible banner. Auto-clears after 5s. */
  banner: SaveBanner | null;
  /** In-flight flag (true while any save is pending). */
  isSaving: boolean;
}

/**
 * Predict the revision letter that the save primitive WILL assign to the
 * next revision, given the current letter. Used by calculators to stamp
 * the Pro PDF footer/metadata before the save round-trip completes. Matches
 * the server-side assembler's "A→B→…→Z→AA" progression.
 */
export function predictNextRevisionLetter(letter: string): string {
  if (letter.length === 0) return 'A';
  const last = letter.charCodeAt(letter.length - 1);
  const Z = 'Z'.charCodeAt(0);
  if (last < Z) {
    return letter.slice(0, -1) + String.fromCharCode(last + 1);
  }
  return predictNextRevisionLetter(letter.slice(0, -1)) + 'A';
}

const NO_PROJECT_TEXT =
  'Sign in and create a project to save your work';
const NO_DRAFT_TEXT =
  'Generate a DRAFT first to enable Pro upgrade';
const SAVE_FAILED_TEXT =
  'Save failed — your PDF downloaded locally.';

export function useCalculatorAutoSave({
  docType,
}: UseCalculatorAutoSaveOptions): UseCalculatorAutoSaveReturn {
  const project = useActiveProject();
  const { save, isSaving } = useSaveToProject();

  const [saved, setSaved] = useState<SavedState | null>(null);
  const [banner, setBanner] = useState<SaveBanner | null>(null);
  const bannerTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showBanner = useCallback((next: SaveBanner) => {
    setBanner(next);
    if (bannerTimeout.current) {
      clearTimeout(bannerTimeout.current);
    }
    bannerTimeout.current = setTimeout(() => setBanner(null), 5000);
  }, []);

  const saveDraft = useCallback(
    async (pdfBlob: Blob, projectIdOverride?: string): Promise<SavedState | null> => {
      const projectId = projectIdOverride ?? project?.id;
      if (!projectId) {
        showBanner({ kind: 'info', text: NO_PROJECT_TEXT });
        return null;
      }
      try {
        const result = await save({
          pdfBlob,
          projectId,
          docType,
          status: 'S0',
        });
        const nextSaved: SavedState = {
          docRegisterId: result.docRegisterId,
          docVersionId: result.docVersionId,
          revisionLetter: result.revisionLetter,
          docNumber: result.docNumber,
          savedAt: result.createdAt,
          status: 'S0',
        };
        setSaved(nextSaved);
        const projectName = project?.name ?? 'project';
        showBanner({
          kind: 'info',
          text: `Saved to ${projectName} as Rev ${result.revisionLetter} · ${result.docNumber}`,
        });
        return nextSaved;
      } catch {
        showBanner({ kind: 'error', text: SAVE_FAILED_TEXT });
        return null;
      }
    },
    [project, save, docType, showBanner],
  );

  const saveProUpgrade = useCallback(
    async (pdfBlob: Blob): Promise<SavedState | null> => {
      if (!saved) {
        showBanner({ kind: 'info', text: NO_DRAFT_TEXT });
        return null;
      }
      if (!project) {
        showBanner({ kind: 'info', text: NO_PROJECT_TEXT });
        return null;
      }
      try {
        const result = await save({
          pdfBlob,
          projectId: project.id,
          docType,
          status: 'S3',
          isProUpgrade: true,
          parentDocRegisterId: saved.docRegisterId,
        });
        const nextSaved: SavedState = {
          docRegisterId: result.docRegisterId,
          docVersionId: result.docVersionId,
          revisionLetter: result.revisionLetter,
          docNumber: result.docNumber,
          savedAt: result.createdAt,
          status: 'S3',
        };
        setSaved(nextSaved);
        const projectName = project.name ?? 'project';
        showBanner({
          kind: 'info',
          text: `Saved to ${projectName} as Rev ${result.revisionLetter} · ${result.docNumber}`,
        });
        return nextSaved;
      } catch {
        showBanner({ kind: 'error', text: SAVE_FAILED_TEXT });
        return null;
      }
    },
    [project, save, docType, saved, showBanner],
  );

  return {
    saveDraft,
    saveProUpgrade,
    saved,
    banner,
    isSaving,
  };
}
