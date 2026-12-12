/**
 * DISTSWMODEL (EBATT-627): FLOOR sheet S-03, the DC distribution single-line diagram plus its device schedule.
 * The composer places the view (fitToSheet sets its viewport), then `notToScale` marks the draft NTS.
 * Pure: the draft is a function of the topology in the request body (DP5).
 */
import { layoutTopologySld } from '../distribution/sld-topology-layout';
import { deviceModel, ratingsAsEntered, RATINGS_AS_ENTERED_NOTE, topologyDevices } from '../distribution/topology-bom';
import { DEVICE_KIND_LABELS, type DistributionTopology } from '../distribution/topology-schema';
import type { DrawingView, SheetTableRow } from './sheet-model';

export type { DistributionTopology } from '../distribution/topology-schema';
export const DISTRIBUTION_SHEET_TITLE = 'DC Distribution — Single-Line Diagram';
export const DISTRIBUTION_SLD_VIEW_ID = 'distribution-sld';
export const SCHEMATIC_NOTE = 'Schematic: not to scale.';

/** S-03's title, its one SLD view, and its schedule rows and notes (the composer's SheetExtras shape). */
export interface DistributionSheetParts {
  title: string;
  view: DrawingView;
  extras: { bom: SheetTableRow[]; notes: string[] };
}

/** The S-03 parts for a topology: the SLD view and a header + one-row-per-device schedule. */
export function distributionSheetParts(t: DistributionTopology): DistributionSheetParts {
  const { extentsMm, rects, polylines, labels } = layoutTopologySld(t);
  const rows: SheetTableRow[] = [
    { cells: ['Ref', 'Device', 'Location', 'Make / model', 'Source', 'Ratings (as entered)', 'Qty'] },
    ...topologyDevices(t).map(({ ref, location, device: d }) => ({
      cells: [ref, DEVICE_KIND_LABELS[d.kind], location, deviceModel(d),
        d.componentId !== undefined ? `Catalogue: ${d.componentId}` : 'Hand entry', ratingsAsEntered(d), '1'],
    })),
  ];
  return {
    title: DISTRIBUTION_SHEET_TITLE,
    view: { id: DISTRIBUTION_SLD_VIEW_ID, extentsMm, polylines, rects, hatches: [], dimLines: [], labels, symbols: [] },
    extras: { bom: rows, notes: [RATINGS_AS_ENTERED_NOTE, SCHEMATIC_NOTE] },
  };
}

/** An SLD is a schematic: its title block reads NTS, never the fitted 1:N (Claim ↔ Effect). Works on the
 *  composer's SheetDraft (top-level scaleNotation) — the composer is its only caller. */
export function notToScale<T extends { scaleNotation: string }>(draft: T): T {
  return { ...draft, scaleNotation: 'NTS' };
}
