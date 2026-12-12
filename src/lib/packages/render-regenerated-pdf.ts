/**
 * EBATT-547 (P15; PRD P15 "Regenerate must re-render or be removed"): renders the Pro
 * PDF for one S3 document from the project's CURRENT state, for the free-regeneration
 * POST. It replaces the placeholder body DocumentsCard used to post, which the route
 * saved as a new S3 revision. Same resolver + producer path as the Pro upgrade
 * (PackageUpgradeModal.tsx:136-180). Browser only: @react-pdf `pdf()` renders client-side,
 * never on the Worker.
 */
import type { DocType } from '@/lib/doc-register/types';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';
import type { ProjectContext } from '@/lib/project-context/types';
import { fetchBatteryReviewStatus } from '@/lib/batteries/review-caveat';
import { hasProducerForDocType, producePDFForDocType } from './producer-dispatch';
import {
  hasCompleteSourceStateForDocType,
  resolveSourceStateForDocType,
} from './source-state-resolver';

/**
 * True when Regenerate can render this doc type from the project record: a producer is
 * registered AND the resolver supplies its template's complete props. A producer alone is
 * not enough; the other resolver cases throw inside the render (tester RA-547B3).
 */
export function canRegenerateDocType(docType: DocType): boolean {
  return hasProducerForDocType(docType) && hasCompleteSourceStateForDocType(docType);
}

/**
 * Fetch the project, resolve the producer `sourceState` for `doc`, render the Pro PDF
 * and return it base64-encoded. Throws on a non-2xx project fetch, a missing project,
 * an unsupported doc type (resolver) or a producer failure; the caller posts nothing.
 */
export async function renderRegeneratedPdfBase64(
  doc: Pick<DocumentsCardRow, 'docType' | 'docNumber' | 'title'>,
  projectId: string,
): Promise<string> {
  const res = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Could not load the project (${res.status})`);
  const project = ((await res.json()) as { result?: { project?: ProjectContext } }).result?.project;
  if (!project) throw new Error('The project response had no project');
  // EBATT-719 Sprint 2: read now, never stored — a status can lapse between two builds.
  const batteryReviewStatus = await fetchBatteryReviewStatus(project.selectedBattery?.batteryId);
  const bytes = await producePDFForDocType({
    docType: doc.docType,
    sourceState: resolveSourceStateForDocType(doc.docType, project, doc, batteryReviewStatus),
    pro: true,
    project: { name: project.name, code: project.projectCode ?? '', id: project.id },
    user: { name: '', email: '' },
  });
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}
