/**
 * useSaveToProject — client hook for persisting a generated PDF into a
 * project's doc-register via POST /api/v1/doc-register/save.
 *
 * Computes SHA-256 in-browser (inside React.useTransition so the main
 * thread stays responsive for multi-MB PDFs), builds a multipart FormData,
 * and calls the unified save primitive route. On success returns the
 * SaveResult payload; on failure exposes a human-readable `error` string
 * and rethrows so callers (calculator "Save to project" buttons, AI-tool
 * UIs) can surface toasts or revert optimistic UI.
 *
 * EBATT-214 Sprint 3.
 */
'use client';

import { useCallback, useState, useTransition } from 'react';
import type { DocType, DocStatus } from '@/lib/doc-register/types';

export interface SaveToProjectInput {
  pdfBlob: Blob;
  projectId: string;
  docType: DocType;
  status: DocStatus;
  isProUpgrade?: boolean;
  parentDocRegisterId?: string;
  title?: string;
}

export interface SaveToProjectResult {
  docRegisterId: string;
  docVersionId: string;
  revisionLetter: string;
  docNumber: string;
  sha256: string;
  createdAt: string;
}

export interface UseSaveToProjectReturn {
  save: (input: SaveToProjectInput) => Promise<SaveToProjectResult>;
  isSaving: boolean;
  error: string | null;
}

async function computeClientSha(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function useSaveToProject(): UseSaveToProjectReturn {
  const [isPending, startTransition] = useTransition();
  const [isRequestPending, setIsRequestPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = useCallback(
    async (input: SaveToProjectInput): Promise<SaveToProjectResult> => {
      setError(null);
      setIsRequestPending(true);

      // Compute SHA-256 in a transition so UI stays responsive for large PDFs.
      // useTransition only lowers priority of React updates it wraps; the
      // promise itself resolves off the main thread via SubtleCrypto.
      const sha256: string = await new Promise((resolve, reject) => {
        startTransition(() => {
          computeClientSha(input.pdfBlob).then(resolve, reject);
        });
      });

      const fd = new FormData();
      fd.append('pdfBlob', input.pdfBlob, 'report.pdf');
      fd.append('projectId', input.projectId);
      fd.append('docType', input.docType);
      fd.append('status', input.status);
      fd.append('sha256', sha256);
      if (input.isProUpgrade) fd.append('isProUpgrade', 'true');
      if (input.parentDocRegisterId)
        fd.append('parentDocRegisterId', input.parentDocRegisterId);
      if (input.title) fd.append('title', input.title);

      try {
        const res = await fetch('/api/v1/doc-register/save', {
          method: 'POST',
          body: fd,
          credentials: 'include',
          cache: 'no-store',
        });

        const json = (await res.json().catch(() => null)) as
          | { success: true; result: SaveToProjectResult }
          | { success: false; error?: { message?: string; type?: string } }
          | null;

        if (!res.ok || !json || json.success !== true) {
          const msg =
            (json && 'error' in json && json.error?.message) ||
            res.statusText ||
            'Failed to save document';
          setError(msg);
          throw new Error(msg);
        }

        return json.result;
      } finally {
        setIsRequestPending(false);
      }
    },
    [],
  );

  return { save, isSaving: isPending || isRequestPending, error };
}
