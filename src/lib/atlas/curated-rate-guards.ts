/**
 * EBATT-408 Sprint 6 / EBATT-491 Sprint 2 — the ingest guards for the CURATED
 * Atlas discharge path (PUT /api/v1/admin/atlas/products/[productId]/discharge-rates).
 *
 * The CSV import path enforces DR-SYN-001 (synthetic C/t fill-in), the
 * chemistry-conditional EODV policy and — since EBATT-491 Sprint 1 —
 * DR-MON-001/DR-MON-002 via ENFORCING_DISCHARGE_RULE_IDS. Before EBATT-408 the
 * curated path enforced none of them, so a reviewer could hand-enter data the
 * importer rejects. These helpers close that gap by calling the SAME shared
 * predicates — `classifyDischargeSeries`, `checkSingleModelMonotonicity` and
 * `checkEodvForChemistry` — so the two paths cannot drift apart again.
 *
 * Extracted from the route to keep it under the 300-line file gate. Pure apart
 * from the one D1 point-read in `checkCuratedRates`; no `server-only`, no Node
 * builtin, so it is Workers-safe and directly unit-testable.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  MappedChemistry,
  ProductDischargeRate,
} from "./curation-schemas";
import { getCuration } from "./curation-queries";
import {
  CHEMISTRY_DEFAULT_MAP,
  type AtlasProductSpecSource,
} from "./promotion-readiness";
import {
  checkEodvForChemistry,
  checkSingleModelMonotonicity,
} from "@/lib/validation/rules/discharge-rules";
import {
  classifyDischargeSeries,
  type DischargePoint,
} from "@/lib/validation/synthetic-discharge";

/**
 * DR-SYN-001's predicate on the curated path; the rejection message, or null when
 * admissible. Groups by end_voltage_vpc ALONE, unlike the CSV rule
 * (discharge-rules.ts:380) which keys on `model_name|end_voltage_vpc`: every row
 * in one PUT belongs to the one product in the URL. That is also why the shared
 * leaf predicate is called directly rather than validateImportData, which would
 * drop every row for want of a model_name and silently pass. Only "derived" is
 * rejected; "unknown" passes deliberately, same reasoning as
 * discharge-rules.ts:388-391 (a two-point upload is not evidence of fabrication).
 */
export function checkCuratedSeriesProvenance(
  rates: ProductDischargeRate[],
): string | null {
  const groups = new Map<number, DischargePoint[]>();
  for (const r of rates) {
    const group = groups.get(r.end_voltage_vpc) ?? [];
    group.push({ durationMinutes: r.duration_minutes, amps: r.amps });
    groups.set(r.end_voltage_vpc, group);
  }
  for (const [endVoltageVpc, points] of groups) {
    const verdict = classifyDischargeSeries(points);
    if (verdict.provenance !== "derived") continue;
    // The literal "DR-SYN-001" is contractual: the operator and the §8.A probe
    // must see the same rule id the CSV path reports for the same defect.
    return (
      `DR-SYN-001: the series at end voltage ${endVoltageVpc}V/cell is not ` +
      `measured data. ${verdict.reason} Enter measured rates from the ` +
      `manufacturer datasheet — rates computed as capacity / time carry no rate ` +
      `information and would produce Kt = 1.0 at every duration (EBATT-408, #702).`
    );
  }
  return null;
}

/**
 * The effective CATALOGUE chemistry for one Atlas product: the reviewer's
 * curation override wins, else the Atlas→catalogue default map. null means the
 * Atlas chemistry has no core-catalog counterpart (promotion-readiness.ts:21-22).
 */
export async function resolveMappedChemistry(
  db: D1Database,
  productId: string,
  product: AtlasProductSpecSource,
): Promise<MappedChemistry | null> {
  return (
    (await getCuration(db, productId))?.chemistry_mapped ??
    CHEMISTRY_DEFAULT_MAP[product.chemistry] ??
    null
  );
}

/**
 * All three curated-path guards in cost order; the rejection message (a 400
 * body), or null when the payload may be written. Synthesis runs first, then
 * monotonicity: both need no DB read, so a fabricated C/t series or a
 * physically impossible one costs no getCuration. The chemistry-EODV check runs
 * last because it is the only one that reads D1.
 *
 * EBATT-491 added the middle guard, and BOTH halves of its position matter.
 * Above the `getCuration` read is a cost choice: sliding it down to sit between
 * `resolveMappedChemistry` and the `!mapped` early return would keep every
 * verdict identical and merely spend a D1 read on a payload already known to be
 * bad. Anywhere BELOW that early return is a behaviour change, not a
 * reordering: a product whose Atlas chemistry has no core-catalogue counterpart
 * returns null there, so a non-monotonic payload would be WRITTEN. Above the
 * EODV loop is semantic too — the loop reports per-row admissibility, while a
 * non-monotonic series is a fault of the series as a whole, and the operator is
 * better served by the structural message.
 *
 * The override read is deliberate rather than consulting CHEMISTRY_DEFAULT_MAP
 * alone: on a route whose entire purpose is reviewer curation, silently ignoring
 * a reviewer's chemistry_mapped would be the wrong trade (super_admin-only write
 * path, no rate limiting). When the mapping is null the EODV check is skipped —
 * promotion readiness already blocks such a product for the stronger reason that
 * no IEEE 485 Kt table exists for its chemistry.
 */
export async function checkCuratedRates(
  db: D1Database,
  productId: string,
  product: AtlasProductSpecSource,
  rates: ProductDischargeRate[],
): Promise<string | null> {
  const synthetic = checkCuratedSeriesProvenance(rates);
  if (synthetic) return synthetic;

  // EBATT-491 — parity with the CSV path, which enforces both monotonicity
  // axes as of Sprint 1. DB-free, so it sits with the synthesis check above
  // the getCuration read. `product.model_number` is a required string
  // (promotion-readiness.ts:44) and is interpolated into the rule message, so
  // the operator sees the real model number rather than a placeholder.
  const monotonicity = checkSingleModelMonotonicity(
    product.model_number,
    rates,
  );
  if (monotonicity) return monotonicity;

  const mapped = await resolveMappedChemistry(db, productId, product);
  if (!mapped) return null;

  for (const r of rates) {
    const bad = checkEodvForChemistry(mapped, r.end_voltage_vpc);
    if (bad) return bad;
  }
  return null;
}
