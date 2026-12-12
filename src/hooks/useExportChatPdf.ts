/**
 * useExportChatPdf — client hook for exporting an AI chat thread to a
 * CHAT_TRANSCRIPT PDF and persisting it in the active project's doc-register.
 *
 * EBATT-268 makes chat export work on the Cloudflare Workers runtime by moving
 * the PDF render off the server (which 500s on `@react-pdf/renderer`'s
 * `renderToBuffer`) and into the browser, following the EBATT-257/266
 * client-render flow.
 *
 * This hook is a thin slice that:
 *   1. POSTs the Sprint-1 *prepare* endpoint
 *      (`/api/v1/ai/threads/[id]/export-pdf`), which returns
 *      `apiSuccess({ input })` where `input` is the assembled
 *      `ChatTranscriptPDFProps` (read as `json.result.input`).
 *   2. Builds the `ChatTranscriptPDF` element from that input via
 *      `React.createElement` (so this stays a plain `.ts` hook — no JSX).
 *   3. Delegates render + save + projectId resolution to the already-shipped
 *      `useSaveAiDeliverable`, persisting it as docType `CHAT_TRANSCRIPT`
 *      (accepted by `/doc-register/save` as of Sprint 2).
 *
 * EBATT-268 Sprint 3. The UI button that calls this hook lands in Sprint 4.
 */
'use client';

import { createElement, useCallback, useState } from 'react';
import { useSaveAiDeliverable } from '@/hooks/useSaveAiDeliverable';
import type { SaveToProjectResult } from '@/hooks/useSaveToProject';
import ChatTranscriptPDF, {
  type ChatTranscriptPDFProps,
} from '@/components/ai/ChatTranscriptPDF';

export interface UseExportChatPdfReturn {
  exportChatPdf: (threadId: string) => Promise<SaveToProjectResult>;
  /** True while either the prepare fetch or the downstream save is in flight. */
  exporting: boolean;
  error: Error | null;
}

export function useExportChatPdf(): UseExportChatPdfReturn {
  const { saveDeliverable, saving } = useSaveAiDeliverable();
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const exportChatPdf = useCallback(
    async (threadId: string): Promise<SaveToProjectResult> => {
      setError(null);
      setPreparing(true);
      try {
        const res = await fetch(`/api/v1/ai/threads/${threadId}/export-pdf`, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok) {
          throw res.status === 401
            ? new Error('Unauthenticated')
            : new Error('export_prepare_failed_' + res.status);
        }
        const json = (await res.json().catch(() => null)) as
          | { result?: { input?: ChatTranscriptPDFProps } }
          | null;
        const input = json?.result?.input;
        if (!input) throw new Error('export_prepare_empty');

        const pdfComponent = createElement(ChatTranscriptPDF, input);
        // AiThreadRow has no title field; derive from the project name.
        const title = `Chat transcript — ${input.project.name}`;
        return await saveDeliverable({
          pdfComponent,
          docType: 'CHAT_TRANSCRIPT',
          title,
        });
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e));
        setError(err);
        throw err;
      } finally {
        setPreparing(false);
      }
    },
    [saveDeliverable],
  );

  return { exportChatPdf, exporting: preparing || saving, error };
}
