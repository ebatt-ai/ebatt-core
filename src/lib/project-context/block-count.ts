/**
 * EBATT-248: System topology derivation (cells-in-series → physical blocks).
 *
 * IEEE 485 sizing returns `cellsInSeries` at the cell level (typically 2 V
 * cells). A monobloc battery packages several cells per unit
 * (`batteries.cell_count`), so the number of physical blocks in series is
 * `ceil(cellsInSeries / cellCount)`, never `cellsInSeries` itself.
 *
 * Pure module: O(1) arithmetic, no I/O, no Date.now/randomness.
 */

/** Advisory surfaced when a clean integer block topology cannot be derived. */
export interface TopologyAdvisory {
  kind: 'non-integer-division' | 'li-ion-bms';
  message: string;
  /** Operator-facing remediation options, in recommended order. */
  recommendations: string[];
}

export interface SystemTopology {
  /** Battery blocks in series. null when not computable (Li-ion BMS / missing inputs). */
  unitsInSeries: number | null;
  /** Parallel strings. Defaults to 1 when not persisted. */
  parallelGroups: number;
  /** Total physical blocks = unitsInSeries × parallelGroups. null when not computable. */
  totalBlocks: number | null;
  method: 'computed' | 'per-vendor-bms' | 'fallback-quantity';
  advisory: TopologyAdvisory | null;
}

/** Chemistries whose series/parallel topology is managed by a vendor BMS. */
const LI_ION_CHEMISTRIES = new Set(['LiFePO4']);

export function deriveSystemTopology(
  ieee485Result: { cellsInSeries?: number } | null,
  battery: { cellCount: number; chemistry: string } | null,
  selectedBattery: { parallelGroups: number | null; quantity: number | null },
): SystemTopology {
  const parallelGroups = selectedBattery.parallelGroups ?? 1;

  if (battery && LI_ION_CHEMISTRIES.has(battery.chemistry)) {
    return {
      unitsInSeries: null,
      parallelGroups,
      totalBlocks: selectedBattery.quantity ?? null,
      method: 'per-vendor-bms',
      advisory: {
        kind: 'li-ion-bms',
        message: 'Series/parallel topology is managed by the vendor BMS.',
        recommendations: ['Confirm block count against the vendor BMS configuration.'],
      },
    };
  }

  const cellsInSeries = ieee485Result?.cellsInSeries;
  const cellsPerUnit = battery?.cellCount;
  if (cellsInSeries == null || cellsPerUnit == null || cellsPerUnit <= 0) {
    return {
      unitsInSeries: null,
      parallelGroups,
      totalBlocks: selectedBattery.quantity ?? null,
      method: 'fallback-quantity',
      advisory: null,
    };
  }

  const raw = cellsInSeries / cellsPerUnit;
  const unitsInSeries = Math.ceil(raw);
  const advisory: TopologyAdvisory | null = Number.isInteger(raw)
    ? null
    : {
        kind: 'non-integer-division',
        message: `${cellsInSeries} cells in series do not divide evenly into ${cellsPerUnit}-cell blocks.`,
        recommendations: [
          'Choose a block voltage that divides the system voltage cleanly.',
          'Use 2 V cells to remove the divisibility constraint.',
          'Round up the block count and re-check the end-of-discharge voltage window.',
        ],
      };

  return {
    unitsInSeries,
    parallelGroups,
    totalBlocks: unitsInSeries * parallelGroups,
    method: 'computed',
    advisory,
  };
}
