// bom-rows.ts — EBATT-252 Sprint 4
// Pure module building the BOM + electrical-characteristics schedule rows
// (`SheetTableRow[]`) that the FLOOR S-02 sheet prints. No `Date.now()` /
// `Math.random()`; both exports are pure functions of their arguments.
//
// `ElectricalInputs` is DEFINED and EXPORTED here (single source of truth) even
// though spec §4 places it under sheet-composer.ts — Sprint 5/6 import it from
// this module, mirroring the Sprint-3 precedent for RoomPlanInputs (R4.1).
import type { BatterySystemData } from '../3d/battery-system-schema';
import type { RackDrawingInputs } from './project-rack';
import type { SheetTableRow } from './sheet-model';

/** EBATT-441 Sprint 7 / ADR-017 (i.4). The ADR-019 voltage window, flattened for
 *  the S-02 schedule. Sourced from `IEEE485Result.voltageWindow` — `inputs` is the
 *  operator's echo (never back-derive: voltage-window.ts:77) and `cells` is
 *  `basis.cells`, NOT `ElectricalInputs.cellsInSeries`, which is hardcoded null at
 *  the only construction site (RoomLayout3DClient.tsx:1075) and is out of scope.
 *  FLOAT IS ABSENT ON PURPOSE: ADR-019 (b) keys float to CONSTRUCTION, which this
 *  repository does not store, and ADR-017:262-265 forbids inferring it. */
export interface BomVoltageWindow {
  /** V/cell, post-default resolution. */
  readonly eodvVpc: number;
  /** V/cell. `null` when the operator supplied no equalizing voltage. */
  readonly equalizeVpc: number | null;
  /** `VoltageWindowVerdict.basis.cells`. */
  readonly cells: number;
}

/** Electrical inputs narrowed from PC.ieee485Result (typed `unknown`) by the
 *  caller; the composer/bom layer is pure over this typed shape. Null fields
 *  print "by vendor". */
export interface ElectricalInputs {
  systemVoltageV: number | null;
  cellsInSeries: number | null;
  designMargin: number | null;
  agingFactor: number | null;
  temperatureCorrection: number | null;
  // Snapshot-derived (P01R BatterySnapshot).
  model: string | null;
  manufacturer: string | null;
  chemistry: string | null;
  blockVoltageV: number | null;
  cellCount: number | null;
  capacityAh: number | null;
  weightKg: number | null;
  seriesGroups: number | null;
  parallelGroups: number | null;
  quantity: number | null;
  /** EBATT-441. OMIT the key when the project has no ADR-019 voltage window —
   *  never send null. `hashDrawingInputs` (sheet-composer.ts:267) canonicalises
   *  this object into the drawing-set idempotency key, and a present `null`
   *  rotates the hash for every existing project. Same rule, same reason, as
   *  `ComposeDrawingSetInput.rack` (sheet-composer.ts:45-46). Optional rather
   *  than required so the 15-key literals in bom-rows.test.ts:11/:29,
   *  sheet-composer.test.ts:23 and DrawingsPanel.test.tsx:31 keep compiling. */
  voltageWindow?: BomVoltageWindow;
}

/** No-blank-cell invariant: absent inputs print "by vendor", never "". */
const cell = (v: string | number | null | undefined): string =>
  v === null || v === undefined || v === '' ? 'by vendor' : String(v);

/** Genuinely-N/A sibling — an em dash rather than the "by vendor" fallback. */
const na = (v: string | number | null | undefined): string =>
  v === null || v === undefined || v === '' ? '—' : String(v);

/** The BOM header. Every data row covers its five columns (EBATT-759, DL-8). */
const BOM_HEADER = ['Item', 'Description', 'Qty', 'Unit wt (kg)', 'Total wt (kg)'];
/** The free-text floor-loading label, fixed verbatim; its row spans the first four columns. */
const FLOOR_LOADING_LABEL = 'indicative — structural verification by others';

/** A row padded with the N/A dash to the header's column count. A row with explicit spans is already aligned.
 *  No row buildBomRows emits today is short (EBATT-759 A1); this guards the next one. Exported for its test. */
export function alignToHeader(row: SheetTableRow): SheetTableRow {
  if (row.spans) return row;
  const missing = BOM_HEADER.length - row.cells.length;
  return missing > 0 ? { cells: [...row.cells, ...Array<string>(missing).fill(na(null))] } : row;
}

/** cell() gated, with a trailing unit appended only when a real value survives. */
const unit = (v: number | null | undefined, u: string): string => {
  const c = cell(v);
  return c === 'by vendor' ? c : `${c} ${u}`;
};

/** Volts to 2 dp for display. 23 * 2.4 === 55.199999999999996 and
 *  23 * 1.85 === 42.550000000000004 in IEEE-754 — both reproduced in this
 *  checkout. A bare String() prints that into a customer's BOM. */
const volts = (v: number): string => String(Math.round(v * 100) / 100);

/** Chemistry → electrolyte type. Unknown chemistry degrades to "by vendor"
 *  (R4.5 — the mapping is not pinned by the spec). */
function electrolyteType(chemistry: string | null): string | null {
  if (!chemistry) return null;
  const c = chemistry.toLowerCase();
  if (/(flooded|wet|vla)/.test(c)) return 'Sulfuric acid (flooded)';
  if (/(vrla|agm|gel|sla)/.test(c)) return 'Sulfuric acid (immobilized)';
  if (/(nicd|ni-cd|nickel)/.test(c)) return 'Potassium hydroxide';
  if (/(li|lfp|lifepo|nmc|lithium)/.test(c)) return 'Non-aqueous (lithium)';
  return null;
}

/**
 * BOM rows: a battery-block line (qty / unit weight / total weight), a
 * per-cabinet payload check, and an indicative floor-loading line. Every row
 * covers the header's five columns, with spans on the payload and
 * floor-loading rows (EBATT-759).
 *
 * Cabinet capacity fields (`max_total_load_kg` / `weight_capacity_per_shelf_kg`)
 * are NOT on `BatterySystemData.cabinet` (R4.2) — read them DEFENSIVELY via a
 * narrowed optional cast, never a bare property access (would not typecheck).
 */
export function buildBomRows(
  systemData: BatterySystemData,
  electrical: ElectricalInputs,
  rack?: RackDrawingInputs
): SheetTableRow[] {
  const { weightKg, quantity, model, manufacturer } = electrical;

  const description = [model, manufacturer].filter(Boolean).join(' — ');
  const totalWeight =
    weightKg !== null && quantity !== null ? weightKg * quantity : null;

  const rows: SheetTableRow[] = [
    { cells: [...BOM_HEADER] },
    {
      cells: [
        'B1',
        cell(description || null),
        cell(quantity),
        cell(weightKg),
        cell(totalWeight),
      ],
    },
  ];

  // Rack rows (EBATT-302 §4.4) — appended immediately after B1 when the
  // design is an open-rack layout. Anchorage design is explicitly by others.
  if (rack) {
    const framesTotal =
      rack.frameWeightKg !== null ? rack.frameWeightKg * rack.rackCount : null;
    rows.push({
      cells: ['R1', `${rack.frameName} — open-frame rack, ${rack.tierCount}-tier`,
        String(rack.rackCount), unit(rack.frameWeightKg, 'kg'), unit(framesTotal, 'kg')],
    });
    rows.push({
      cells: ['R2', `Seismic anchor kit (${cell(rack.seismicRating)}) — anchorage design by others`,
        String(rack.rackCount), na(null), na(null)],
    });
  }

  // Per-cabinet payload check — capacity read defensively (R4.2 / F4.1).
  const capacity =
    (systemData.cabinet as { max_total_load_kg?: number | null }).max_total_load_kg ??
    (systemData.cabinet as { weight_capacity_per_shelf_kg?: number | null })
      .weight_capacity_per_shelf_kg ??
    null;
  const blocksPerCabinet = systemData.layout.blocks_per_cabinet ?? null;
  const load =
    weightKg !== null && blocksPerCabinet !== null
      ? weightKg * blocksPerCabinet
      : null;
  const flag =
    capacity !== null && load !== null && load > capacity ? 'exceeds' : 'by vendor';
  // EBATT-759 A1: the load sits under "Total wt (kg)" (bare number, as B1's total), the capacity check reads as
  // one remark across Description to Unit wt.
  const remark = capacity === null
    ? 'rating by vendor — confirm with vendor'
    : `rated ${capacity} kg — ${flag === 'exceeds' ? 'payload exceeds rating' : 'confirm with vendor'}`;
  rows.push({ cells: ['Per-cabinet payload', remark, cell(load)], spans: [1, 3, 1] });

  // Indicative floor loading (kg/m²) — label is fixed verbatim.
  const areaM2 =
    (systemData.layout.all_cabinets_width / 1000) *
    (systemData.layout.all_cabinets_depth / 1000);
  // "by vendor" when weight is unknown; genuine N/A ("—") when there is no
  // footprint area to load against. Rack mode replaces ONLY the value cell:
  // the engine's frame-inclusive floorLoadingKgM2 (EBATT-302 §4.4) under the
  // same verbatim label.
  const loadingCell = rack
    ? rack.floorLoadingKgM2 === null
      ? cell(null)
      : `${Math.round(rack.floorLoadingKgM2)} kg/m²`
    : totalWeight === null
      ? cell(null)
      : areaM2 > 0
        ? `${Math.round(totalWeight / areaM2)} kg/m²`
        : na(null);
  rows.push({ cells: [FLOOR_LOADING_LABEL, loadingCell], spans: [BOM_HEADER.length - 1, 1] });

  return rows.map(alignToHeader);
}

/** Composite "float / equalize / EODV" cell. Float is ALWAYS "by vendor" (§2.6):
 *  ADR-019 (b) keys float to CONSTRUCTION, which this repository does not store,
 *  and ADR-017:262-265 forbids inferring it from CONSTRUCTION_VOLTAGES.
 *  With no window at all, returns cell(null) — a single "by vendor" — so the
 *  all-null invariant at bom-rows.test.ts:145-155 holds unchanged. */
const perCellVoltages = (w: BomVoltageWindow | undefined): string =>
  w === undefined
    ? cell(null)
    : `${cell(null)} / ${w.equalizeVpc === null ? cell(null) : volts(w.equalizeVpc)} / ${volts(w.eodvVpc)} V/cell`;

/** Per-string sibling: `cells × V/cell`, both products through the 2-dp display
 *  helper (23 × 2.4 === 55.199999999999996 raw). The cell count is the verdict's
 *  `basis.cells`, carried on the window — NOT `ElectricalInputs.cellsInSeries`. */
const perStringVoltages = (w: BomVoltageWindow | undefined): string =>
  w === undefined
    ? cell(null)
    : `${cell(null)} / ${w.equalizeVpc === null ? cell(null) : volts(w.equalizeVpc * w.cells)} / ${volts(w.eodvVpc * w.cells)} V (${w.cells} cells)`;

/**
 * Electrical-characteristics schedule rows (label + value), in spec §5 Sprint-4
 * enumeration order. EVERY value cell routes through `cell()`/`unit()`/`na()`,
 * so an all-null `ElectricalInputs` still yields a non-empty value per row.
 */
export function buildElectricalRows(electrical: ElectricalInputs): SheetTableRow[] {
  const e = electrical;

  const strings =
    e.seriesGroups !== null && e.parallelGroups !== null
      ? `${e.seriesGroups}×${e.parallelGroups}`
      : null;
  const modelMfr = [e.model, e.manufacturer].filter(Boolean).join(' — ');
  const totalWeight =
    e.weightKg !== null && e.quantity !== null ? e.weightKg * e.quantity : null;

  return [
    { cells: ['Characteristic', 'Value'] },
    { cells: ['Nominal system voltage', unit(e.systemVoltageV, 'V')] },
    { cells: ['Cells in series', cell(e.cellsInSeries)] },
    { cells: ['Cells per block', cell(e.cellCount)] },
    { cells: ['Block voltage', unit(e.blockVoltageV, 'V')] },
    { cells: ['Blocks per string', cell(e.seriesGroups)] },
    { cells: ['Strings (S×P)', cell(strings)] },
    { cells: ['Model / manufacturer', cell(modelMfr || null)] },
    { cells: ['Nominal capacity (Ah @ C-rate to EODV @ 25 °C)', unit(e.capacityAh, 'Ah')] },
    { cells: ['Float / equalize / EODV (per cell)', perCellVoltages(e.voltageWindow)] },
    { cells: ['Float / equalize / EODV (per string)', perStringVoltages(e.voltageWindow)] },
    { cells: ['Design margin', cell(e.designMargin)] },
    { cells: ['Aging factor', cell(e.agingFactor)] },
    { cells: ['Temperature correction', cell(e.temperatureCorrection)] },
    { cells: ['Estimated short-circuit current', cell(null)] },
    { cells: ['Total battery weight', unit(totalWeight, 'kg')] },
    { cells: ['Heaviest single item', unit(e.weightKg, 'kg')] },
    { cells: ['Electrolyte type', cell(electrolyteType(e.chemistry))] },
    { cells: ['Charger count / rating', cell(null)] },
  ];
}
