/**
 * useSubmitExpertReply — client hook for a consultant submitting an expert
 * reply. Renders the EXPERT_ADVICE PDF in the browser, hashes it, and POSTs
 * the multipart payload to the Sprint-1 reply route
 * (`POST /api/v1/expert-queue/[id]/reply`).
 *
 * EBATT-269 makes the expert-reply flow work on the Cloudflare Workers runtime
 * by producing the PDF client-side (the route's former server render via
 * `renderToBuffer` 500s on the Worker). This mirrors the established client
 * render → SHA-256 → multipart-upload pattern in `useSaveToProject` (EBATT-214)
 * and the createElement-without-JSX `.ts` hook shape in `useExportChatPdf`
 * (EBATT-268).
 *
 * `props.reply` is the single source of truth: it both renders into the PDF and
 * is sent as the `replyText` form field, so the stored message body cannot
 * diverge from the rendered document. `answeredAt` feeds only the PDF header —
 * the route sets the authoritative `answered_at` server-side.
 *
 * EBATT-269 Sprint 2. The hook is intentionally unwired; the
 * `/expert-queue/[id]` page that calls it lands in Sprint 3.
 */
'use client';

import { createElement, useCallback, useState } from 'react';
import { generatePdfBlob } from '@/lib/design-package/compiler';
import ExpertAdvicePDF, {
  type ExpertAdvicePDFProps,
} from '@/components/comms/ExpertAdvicePDF';

export interface SubmitExpertReplyResult {
  docRegisterId: string;
  docVersionId: string;
  threadId: string;
  notifiedUser: boolean;
}

export interface UseSubmitExpertReplyReturn {
  submitReply: (
    requestId: string,
    props: ExpertAdvicePDFProps,
  ) => Promise<SubmitExpertReplyResult>;
  submitting: boolean;
  error: string | null;
}

async function computeClientSha(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function useSubmitExpertReply(): UseSubmitExpertReplyReturn {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitReply = useCallback(
    async (
      requestId: string,
      props: ExpertAdvicePDFProps,
    ): Promise<SubmitExpertReplyResult> => {
      setError(null);
      setSubmitting(true);
      try {
        // Render the EXPERT_ADVICE PDF in the browser (no JSX, keep file .ts).
        const element = createElement(ExpertAdvicePDF, props);
        const bytes = await generatePdfBlob(element);
        // Wrap the rendered bytes as a Blob via the underlying ArrayBuffer —
        // the established repo idiom (compiler-filing.tsx:110) that keeps the
        // BlobPart type concrete (Uint8Array is generic over ArrayBufferLike).
        const pdfBlob = new Blob([bytes.buffer as ArrayBuffer], {
          type: 'application/pdf',
        });
        const sha256 = await computeClientSha(pdfBlob);

        // props.reply is the single source of truth for the stored body.
        const fd = new FormData();
        fd.append('replyText', props.reply);
        fd.append('sha256', sha256);
        fd.append('pdfBlob', pdfBlob, 'expert-advice.pdf');

        const res = await fetch(
          `/api/v1/expert-queue/${encodeURIComponent(requestId)}/reply`,
          {
            method: 'POST',
            body: fd,
            credentials: 'include',
            cache: 'no-store',
          },
        );

        const json = (await res.json().catch(() => null)) as
          | { success: true; result: SubmitExpertReplyResult }
          | { success: false; error?: { message?: string; type?: string } }
          | null;

        if (!res.ok || !json || json.success !== true) {
          const msg =
            (json && 'error' in json && json.error?.message) ||
            res.statusText ||
            'Failed to submit expert reply';
          setError(msg);
          throw new Error(msg);
        }

        return json.result;
      } finally {
        setSubmitting(false);
      }
    },
    [],
  );

  return { submitReply, submitting, error };
}
