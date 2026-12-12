/**
 * useSaveAiDeliverable — client hook for saving AI-emitted deliverables
 * (installation checklists, container loading plans, etc.) into a project's
 * doc-register.
 *
 * Composes the Sprint-3 `useSaveToProject` primitive with:
 *   - `useProjectContext()` to read the active project's id.
 *   - `@react-pdf/renderer` `pdf(...).toBlob()` for client-side PDF rendering.
 *   - Status default of `S1` (FR-ai-3): AI-emitted deliverables are authored
 *     by the LLM under user supervision and default to "Issued for Review".
 *   - Error remapping: HTTP 401 → 'Unauthenticated', 500 → 'save_failed'.
 *
 * Throws `NO_ACTIVE_PROJECT` before any async work when no project is active
 * so chat cards can hide their Save button (not merely disable it).
 *
 * EBATT-215 Sprint 5 Phase 1.
 */
'use client';

import { useCallback, useState } from 'react';
import type { ReactElement } from 'react';
import { useProjectContext } from '@/hooks/useProjectContext';
import {
  useSaveToProject,
  type SaveToProjectResult,
} from '@/hooks/useSaveToProject';
import type { DocStatus, DocType } from '@/lib/doc-register/types';

export interface SaveAiDeliverableInput {
  /** @react-pdf element rendered client-side via pdf(element).toBlob(). */
  pdfComponent: ReactElement;
  docType: DocType;
  /** Defaults to 'S1' per FR-ai-3. */
  status?: DocStatus;
  title?: string;
  isProUpgrade?: boolean;
  parentDocRegisterId?: string;
}

export interface UseSaveAiDeliverableReturn {
  saveDeliverable: (
    input: SaveAiDeliverableInput,
  ) => Promise<SaveToProjectResult>;
  saving: boolean;
  error: Error | null;
}

/**
 * Dynamically import @react-pdf/renderer so the chat-bundle stays
 * tree-shake-friendly on routes that never save AI deliverables.
 */
async function renderPdfToBlob(component: ReactElement): Promise<Blob> {
  const mod = await import('@react-pdf/renderer');
  return mod.pdf(component as never).toBlob();
}

function remapError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/unauthorized|401/i.test(msg)) return new Error('Unauthenticated');
  if (/internal server|500/i.test(msg)) return new Error('save_failed');
  return err instanceof Error ? err : new Error(msg);
}

/**
 * EBATT-216 post-deploy #47 — bootstrap a default project for authed-no-project
 * users on first save. POSTs to the thin route that wraps ensureDefaultProject.
 */
async function ensureDefaultProjectId(): Promise<string> {
  const res = await fetch('/api/v1/project-context/ensure-default', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('ensure_default_failed');
  }
  const json = (await res.json().catch(() => null)) as
    | { result?: { id?: string } }
    | null;
  const id = json?.result?.id;
  if (!id) throw new Error('ensure_default_failed');
  return id;
}

export function useSaveAiDeliverable(): UseSaveAiDeliverableReturn {
  const { project, activate } = useProjectContext();
  const { save } = useSaveToProject();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const saveDeliverable = useCallback(
    async (input: SaveAiDeliverableInput): Promise<SaveToProjectResult> => {
      setError(null);
      setSaving(true);
      try {
        let projectId = project?.id ?? null;
        if (!projectId) {
          projectId = await ensureDefaultProjectId();
          // Non-fatal: even if activate fails we can still save with the id.
          await activate(projectId).catch(() => {
            /* best-effort UI sync */
          });
        }
        const pdfBlob = await renderPdfToBlob(input.pdfComponent);
        return await save({
          pdfBlob,
          projectId,
          docType: input.docType,
          status: input.status ?? 'S1',
          title: input.title,
          isProUpgrade: input.isProUpgrade,
          parentDocRegisterId: input.parentDocRegisterId,
        });
      } catch (e) {
        const mapped = remapError(e);
        setError(mapped);
        throw mapped;
      } finally {
        setSaving(false);
      }
    },
    [project, activate, save],
  );

  return { saveDeliverable, saving, error };
}
