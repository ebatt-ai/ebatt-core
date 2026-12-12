/**
 * Source-state types per DocType for the producer dispatcher (EBATT-226 Sprint 1).
 *
 * Each entry maps a DocType to the shape of the `sourceStateJson` blob that
 * `producePDFForDocType` will pass into the matching template. The dispatcher
 * itself accepts `unknown` and casts inside each producer wrapper — this union
 * is informational/typing only.
 *
 * For AI-deliverable DocTypes (INSTALL/MAINT/CONTAINER/LOGISTICS/CERT485/
 * CERT50272/SDS/SHIP/HAZMAT) the precise shape is verified in Sprint 3 — see
 * spec §2.4 / §11.2 — and is left as `Record<string, unknown>` for now.
 */
import type { IEEE485Result } from '@/lib/calculations/shared/types';
import type {
  IEEE485PDFReportProps,
  HydrogenVentingPDFReportProps,
} from '@/generated/types';
import type { ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';

/** Open-ended payload for AI-deliverable DocTypes (Sprint 3 will narrow). */
export type AiDeliverableSource = Record<string, unknown>;

export interface SourceStateByDocType {
  IEEE485: IEEE485PDFReportProps;
  H2VENT: HydrogenVentingPDFReportProps;
  SLD: Record<string, unknown>;
  // Drawing DocTypes carry the P06/P07 engine input on the server render path
  // (EBATT-254 Sprint 5). The dispatcher's runtime shape-guard still tolerates
  // the legacy ProjectContext shape (the client modal) until that cutover —
  // this typing is informational only (the dispatcher accepts `unknown`).
  FLOOR: ComposeDrawingSetInput;
  FLOOR3D: ComposeDrawingSetInput;
  ELEVATION_2D: ComposeDrawingSetInput;
  INSTALL: AiDeliverableSource;
  MAINT: AiDeliverableSource;
  CONTAINER: AiDeliverableSource;
  LOGISTICS: AiDeliverableSource;
  PO: Record<string, unknown>;
  HYBRID: Record<string, unknown>;
  CERT485: AiDeliverableSource & { ieee485Result?: IEEE485Result };
  CERT50272: AiDeliverableSource;
  // Sprint 3 additions — Sprint 4+5 may narrow these further once each
  // template's prop interface is settled.
  SDS: AiDeliverableSource;
  SHIP: AiDeliverableSource;
  HAZMAT: AiDeliverableSource;
}
