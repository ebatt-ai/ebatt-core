/**
 * useGenerateDrawings — client hook that drives the EBATT-257 two-round-trip
 * "generate drawings" flow in the browser:
 *
 *   prepare (server compose + doc-number peek)
 *     → render one PDF per ISSUED document client-side (`pdf().toBlob()`): the
 *       types prepare numbered (EBATT-758: no FLOOR3D without a 3D snapshot)
 *     → save (multipart ingest: save each, R2 input persist, drawingSet PATCH)
 *     → single bounded mismatch-retry per document
 *
 * Server-side PDF rendering is impossible on Cloudflare Workers
 * (`.claude/rules/project-stack.md`), so the bytes are produced here and POSTed
 * back. This mirrors the `pdf(element).toBlob()` convention proven in
 * `useSaveAiDeliverable.ts`.
 *
 * No JSX: the spec mandates this file's `.ts` extension, so the renderer element
 * is built with `React.createElement(DrawingSheetPDF, …)` (R2).
 *
 * Both `@react-pdf/renderer` and `DrawingSheetPDF` are loaded with `import()`
 * only when `generate` runs, so the PDF stack stays out of the `/design-studio`
 * eager bundle (EBATT-BUGFIX-1699); the render and the mismatch retry use that
 * one loaded component.
 *
 * EBATT-257 Sprint 3.
 */
'use client';

import { createElement, useCallback, useState, type ComponentType } from 'react';
import type { DrawingSheetPDFProps } from '@/components/pdf/drawing/DrawingSheetPDF';
import type { BatterySystemData } from '@/lib/3d/battery-system-schema';
import type {
  ElectricalInputs,
  EquipmentDrawingInputs,
  RackDrawingInputs,
  RoomPlanInputs,
} from '@/lib/drawings/sheet-composer';
import type { DrawingSheet } from '@/lib/drawings/sheet-model';
import type { DistributionTopology } from '@/lib/distribution/topology-schema';

type DocType = 'FLOOR' | 'ELEVATION_2D' | 'FLOOR3D';
const DOC_TYPES: DocType[] = ['FLOOR', 'ELEVATION_2D', 'FLOOR3D'];

export interface GenerateDrawingsInput {
  projectId: string;
  systemData: BatterySystemData;
  room: RoomPlanInputs;
  electrical: ElectricalInputs;
  /** explicit ISO date — supplied by the caller (no Date.now() in the lib). */
  issueDate: string;
  /** Rack mode only (EBATT-302). OMIT in cabinet mode — never null (hash contract, spec §4.6). */
  rack?: RackDrawingInputs;
  /** Equipment-rack designs only (EBATT-599). OMIT otherwise — never null (hash contract §4.6). */
  equipment?: EquipmentDrawingInputs;
  /** EBATT-631: the studio's effective topology (DISTSWMODEL DP5). OMIT without one — never null (hash §4.6). */
  distribution?: DistributionTopology;
}

/** Mirrors the save route's per-document response (`route.ts` §4.2). */
export interface SavedDrawing {
  docType: DocType;
  docRegisterId: string;
  docNumber: string;
  revisionLetter: string;
  numberMismatch: boolean;
}

export interface UseGenerateDrawingsReturn {
  generate: (input: GenerateDrawingsInput) => Promise<SavedDrawing[]>;
  busy: boolean;
  error: string | null;
}

/** prepare endpoint's `apiSuccess(...).result` payload (§4.1). */
interface PrepareResult {
  sheetsByType: Record<DocType, DrawingSheet[]>;
  docNumbers: Partial<Record<DocType, string>>;
  inputsHash: string;
  status: 'S0';
}

/** Build the S0 register-document element for one group of sheets with the
 *  lazily loaded renderer component. */
function renderElement(
  Sheet: ComponentType<DrawingSheetPDFProps>,
  sheets: DrawingSheet[],
): ReturnType<typeof createElement> {
  return createElement(Sheet, { sheets, status: 'S0' as const });
}

export function useGenerateDrawings(): UseGenerateDrawingsReturn {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = useCallback(
    async (input: GenerateDrawingsInput): Promise<SavedDrawing[]> => {
      setBusy(true);
      setError(null);
      try {
        const { projectId, systemData, room, electrical, issueDate, rack, equipment, distribution } = input;
        // Reused verbatim for the multipart `composeInput` so the server
        // re-derives the same inputsHash it peeked numbers against.
        const composeBody = {
          systemData,
          room,
          electrical,
          issueDate,
          ...(rack ? { rack } : {}),
          ...(equipment ? { equipment } : {}),
          ...(distribution ? { distribution } : {}),
        };

        // 1. prepare — server composes the sheets + peeks a number per issued document.
        const prepRes = await fetch(
          `/api/v1/projects/${projectId}/drawings/prepare`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(composeBody),
          },
        );
        if (!prepRes.ok) {
          throw new Error(`Prepare failed (${prepRes.status})`);
        }
        const { sheetsByType, docNumbers } = (await prepRes.json())
          .result as PrepareResult;

        // 2. render — one browser-rendered PDF per ISSUED document: exactly the types prepare peeked a number for
        // (EBATT-758: no FLOOR3D without a 3D snapshot). The renderer and the sheet component are fetched here, on
        // click (EBATT-BUGFIX-1699).
        const issued = DOC_TYPES.filter((t) => docNumbers[t] !== undefined);
        const [{ pdf }, { DrawingSheetPDF }] = await Promise.all([
          import('@react-pdf/renderer'),
          import('@/components/pdf/drawing/DrawingSheetPDF'),
        ]);
        const blobs: Partial<Record<DocType, Blob>> = {};
        for (const t of issued) {
          blobs[t] = await pdf(
            renderElement(DrawingSheetPDF, sheetsByType[t]) as never,
          ).toBlob();
        }

        // 3. save — multipart ingest of the issued documents.
        const fd = new FormData();
        for (const t of issued) {
          fd.append(`pdf_${t}`, blobs[t] as Blob, `${t}.pdf`);
        }
        fd.append('composeInput', JSON.stringify(composeBody));
        fd.append('expectedDocNumbers', JSON.stringify(docNumbers));

        // Do NOT set Content-Type — the browser sets the multipart boundary.
        const saveRes = await fetch(`/api/v1/projects/${projectId}/drawings`, {
          method: 'POST',
          credentials: 'include',
          body: fd,
        });
        if (!saveRes.ok) {
          throw new Error(`Save failed (${saveRes.status})`);
        }
        const saved = ((await saveRes.json()).result.drawings as SavedDrawing[]);

        // 4. mismatch retry — bounded to once per type. The title block carries
        // the peeked number; on a concurrent same-type save the authoritative
        // number diverged, so re-stamp + re-render that one group and re-save it
        // as a pro-upgrade. A failed retry is swallowed: the row already
        // persisted at S0 — only the printed title-block number is stale.
        for (let i = 0; i < saved.length; i++) {
          const d = saved[i];
          if (!d.numberMismatch) continue;
          try {
            for (const s of sheetsByType[d.docType]) {
              s.titleBlock.docNumber = d.docNumber;
            }
            const blob = await pdf(
              renderElement(DrawingSheetPDF, sheetsByType[d.docType]) as never,
            ).toBlob();
            const retryFd = new FormData();
            retryFd.append(`pdf_${d.docType}`, blob, `${d.docType}.pdf`);
            retryFd.append('composeInput', JSON.stringify(composeBody));
            retryFd.append(
              'expectedDocNumbers',
              JSON.stringify({ [d.docType]: d.docNumber }),
            );
            retryFd.append('isProUpgrade', 'true');
            retryFd.append('parentDocRegisterId', d.docRegisterId);

            const retryRes = await fetch(
              `/api/v1/projects/${projectId}/drawings`,
              { method: 'POST', credentials: 'include', body: retryFd },
            );
            if (retryRes.ok) {
              const retried = (await retryRes.json()).result
                .drawings as SavedDrawing[];
              if (retried[0]) saved[i] = retried[0];
            }
          } catch {
            // Swallow — the original S0 row stands; only the number is stale.
          }
        }

        return saved;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        setError(message);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  return { generate, busy, error };
}

export default useGenerateDrawings;
