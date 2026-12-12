// EBATT-807 test helper: the E-01 vertical chain as projectEquipmentRack emitted it before EBATT-807 — every
// slot's bottom and top pushed as a tick (project-equipment-rack.ts:188-198 at 66d88d695). Applying it to a
// post-change view restores the pre-change bytes, which proves the run merge is the only delta. It imports
// nothing from project-equipment-rack.ts (a local structural input type), and only the pure chain builder, the
// producer-side tick dedupe and RU_MM — a later spec that changes those reverts its own change first (newest-first).
import { RU_MM } from '../../../calculations/shared/ru-slotting-types';
import { buildDimensionChains } from '../../dimensioning';
import { sortedUniqueTicks } from '../../project-cabinet';
import type { DrawingView } from '../../sheet-model';

/** The fields the pre-EBATT-807 chain read (project-equipment-rack.ts:188, :203 at 66d88d695). */
export interface RackRunsInputs {
  heightMm: number;
  plinthMm: number;
  wallMounted: boolean;
  slots: ReadonlyArray<{ startRu: number; ruHeight: number }>;
  batteryTiers?: { tierPitchMm: number; shelfMm: number; blockHeightMm: number; perTier: readonly number[] };
}

const EQUIPMENT_FRONT_VIEW_ID = 'equipment-front';

/** project-equipment-rack.ts:188-203 at 66d88d695, verbatim: every slot's bottom and top, plus each tier's block top. */
function perSlotVertical(e: RackRunsInputs): number[] {
  const base = e.wallMounted ? 0 : e.plinthMm;
  const ruY = (i: number): number => base + i * RU_MM;
  const vertical: number[] = [0, base, e.heightMm];
  for (const s of e.slots) vertical.push(ruY(s.startRu - 1), ruY(s.startRu - 1 + s.ruHeight));
  const t = e.batteryTiers;
  if (t) t.perTier.forEach((_, k) => vertical.push(base + k * t.tierPitchMm + t.shelfMm + t.blockHeightMm));
  return vertical;
}

/** `view` with its pre-EBATT-807 vertical chain (buildDimensionChains over the per-slot ticks). Horizontal
 *  lines keep their order ahead of the vertical ones, as one combined buildDimensionChains call emitted them;
 *  every other field is carried over, so the key order is the view's own. A non-equipment view is unchanged. */
export function revertP06View(view: DrawingView, e: RackRunsInputs): DrawingView {
  if (view.id !== EQUIPMENT_FRONT_VIEW_ID) return view;
  const vertical = buildDimensionChains([{
    axis: 'vertical', baselineMm: 0, alongMm: 0, ticks: sortedUniqueTicks(perSlotVertical(e)), startTier: 1,
  }]);
  const dimLines = [...view.dimLines.filter((d) => d.axis === 'horizontal'), ...vertical];
  return { ...view, dimLines };
}
