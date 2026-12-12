/**
 * EBATT-548 §8.A catalogue fixture and search-result checks (legs RA-548a, RA-548f, RA-548g) for
 * scripts/verify-ebatt-548-battery-search-project-runtime.ts. Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-542-selection-vent-legs.ts).
 *
 * `runSql` is a copy of scripts/lib/ebatt-542-local-d1.ts's, not an import: that file says it has
 * no other caller, and two specs' probes should not share a helper. It goes through
 * ./local-d1-sqlite.ts (`node:sqlite` on the same SQLite file the preview Worker serves;
 * EBATT-BUGFIX-1247 replaced a `wrangler d1 execute --local` process per call). Every value in the
 * SQL is a fixture constant below, never input.
 */
import { bankCapacityText } from "../../src/app/battery-search/search-form";

import { runSqlite } from "./local-d1-sqlite";

type Row = Record<string, unknown>;
// Untyped wire JSON: the checks probe optional paths and print what they find.
type Json = Record<string, any>;

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

/** Runs SQL against the local D1; returns the LAST statement's rows. */
export function runSql(command: string): Row[] {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** The IEEE 485 result the fixture project stores (ieee485Result.requiredCellCapacity). */
export const SEARCHED_MIN_AH = 320;
export const PROJECT_VOLTAGE = 108;
/** Float noise in unit × strings, not an engineering margin. */
const AH_TOLERANCE = 1e-9;
/** The engine's compatible-voltage window: series × unit voltage within 5 % of the system voltage. */
const VOLTAGE_WINDOW = 0.05;

/** The body handleSearch builds from the hydrated ZR-108 form (BatterySearchClient.tsx handleSearch). */
export const PAGE_BODY = {
  systemVoltage: PROJECT_VOLTAGE,
  chemistry: "VRLA",
  applicationType: "substation",
  criticality: "standard",
  temperatureMin: 15,
  temperatureMax: 30,
  minCapacityAh: SEARCHED_MIN_AH,
  dischargeTimeMinutes: 480,
} as const;
/** What the page sends once the user clicks Preference on the pending project value. */
export const SOFT_REQUIREMENT = { minimumYears: 10, provenance: "user_confirmed_soft" } as const;

const MANUFACTURER_ID = 5480000;
const MANUFACTURER = "EBATT-548 Fixture Co";
/** 12 V VRLA monoblocs: 9 in series make 108 V. 100 and 200 Ah sit below the 320 Ah minimum. */
const CATALOGUE = [
  { id: 5480001, model: "EBATT-548 12V100", ah: 100, kg: 24, life: 8 },
  { id: 5480002, model: "EBATT-548 12V200", ah: 200, kg: 48, life: 12 },
  { id: 5480003, model: "EBATT-548 12V340", ah: 340, kg: 82, life: 15 },
] as const;
const IDS = CATALOGUE.map((b) => b.id).join(", ");

/**
 * Delete-then-insert, child-first; the manufacturer by id OR name because `manufacturers.name` is
 * UNIQUE. No discharge-rate rows: with no peak current the discharge verdict is `not-applicable`
 * and every row is ranked. `tenant_id` is explicit and `deactivated_at` stays NULL.
 */
function catalogueSeedSql(): string {
  const batteries = CATALOGUE.map((b) =>
    `(${b.id}, ${MANUFACTURER_ID}, '${b.model}', 'EBATT-548 §8.A', 'VRLA', 12.0, 6, ${b.ah.toFixed(1)}, ${b.kg.toFixed(1)}, 330, 173, 220, ${b.life}, 'ebatt')`);
  return `
DELETE FROM discharge_rates WHERE battery_id IN (${IDS});
DELETE FROM batteries WHERE id IN (${IDS});
DELETE FROM manufacturers WHERE id = ${MANUFACTURER_ID} OR name = '${MANUFACTURER}';
INSERT INTO manufacturers (id, name, country) VALUES (${MANUFACTURER_ID}, '${MANUFACTURER}', 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage,
  cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES ${batteries.join(",\n  ")};`.trim();
}

/** RA-548a: seed the fixture, then read the three rows back from the same local D1. */
export function seedCatalogueLeg(): [boolean, string] {
  runSql(catalogueSeedSql());
  const rows = runSql(`SELECT id, nominal_capacity_ah FROM batteries WHERE id IN (${IDS}) ORDER BY id`);
  const ah = rows.map((r) => Number(r.nominal_capacity_ah));
  const ok = ah.length === 3 && ah[0] === 100 && ah[1] === 200 && ah[2] === 340;
  return [ok, `read back ${JSON.stringify(rows)}`];
}

/** Recommendation plus alternatives, as the page renders them. */
function cards(result: Json): Json[] {
  return [...(result.recommendation ? [result.recommendation] : []), ...((result.alternatives as Json[] | undefined) ?? [])];
}

const describeCards = (list: Json[]): string =>
  list.map((c) => `${c.battery?.id}:${c.battery?.nominal_capacity_ah}Ah×${c.configuration?.stringsInParallel}P=${c.configuration?.providedCapacityAh}`).join(", ");

/** The first card that breaks the invariant, or null. The same checks RA-548f and RA-548g run. */
function badCard(list: Json[]): string | null {
  for (const c of list) {
    const unitAh = c.battery?.nominal_capacity_ah;
    const unitV = c.battery?.nominal_voltage;
    const { stringsInParallel: p, cellsInSeries: s, providedCapacityAh: bank } = c.configuration ?? {};
    if ([unitAh, unitV, p, s, bank].some((v) => typeof v !== "number")) return `card ${c.battery?.id} lacks numbers`;
    if (bank < SEARCHED_MIN_AH - AH_TOLERANCE) return `card ${c.battery.id} bank ${bank} Ah < ${SEARCHED_MIN_AH}`;
    if (Math.abs(bank - p * unitAh) > AH_TOLERANCE) return `card ${c.battery.id} bank ${bank} ≠ ${p} × ${unitAh}`;
    if (Math.abs(s * unitV - PROJECT_VOLTAGE) / PROJECT_VOLTAGE > VOLTAGE_WINDOW) return `card ${c.battery.id} ${s} × ${unitV} V outside 108 V ±5 %`;
    const text = bankCapacityText(p, unitAh, bank, SEARCHED_MIN_AH);
    if (!text.endsWith(`meets the ${SEARCHED_MIN_AH} Ah minimum`)) return `card ${c.battery.id} text ${JSON.stringify(text)}`;
  }
  return null;
}

/** RA-548f: every card meets 320 Ah, one is a sub-320 Ah unit in ≥ 2 strings, no assessment. */
export function unconfirmedSearchChecks(status: number, json: Json | null, text: string): [boolean, string] {
  const result = json?.result as Json | undefined;
  if (status !== 200 || json?.success !== true || !result?.recommendation) {
    return [false, `got ${status}, success ${json?.success}, recommendation ${result?.recommendation ? "set" : "null"} — ${text}`];
  }
  const list = cards(result);
  const bad = badCard(list);
  if (bad) return [false, `${bad}; cards ${describeCards(list)}`];
  const nonVacuous = list.some((c) => c.battery.nominal_capacity_ah < SEARCHED_MIN_AH && c.configuration.stringsInParallel >= 2);
  if (!nonVacuous) return [false, `no sub-${SEARCHED_MIN_AH} Ah unit in ≥ 2 strings; cards ${describeCards(list)}`];
  const assessed = "designLifeAssessment" in result;
  return [!assessed, `designLifeAssessment present though none was sent: ${JSON.stringify(result.designLifeAssessment)}`];
}

/** RA-548g: the confirmed soft requirement reaches the engine as ranked_down; cards still meet 320 Ah. */
export function confirmedSearchChecks(status: number, json: Json | null, text: string): [boolean, string] {
  const result = json?.result as Json | undefined;
  if (status !== 200 || json?.success !== true || !result) return [false, `got ${status} — ${text}`];
  const a = result.designLifeAssessment as Json | undefined;
  const reqOk = a?.requirement?.minimumYears === SOFT_REQUIREMENT.minimumYears
    && a?.requirement?.provenance === SOFT_REQUIREMENT.provenance
    && Object.keys(a.requirement).length === 2;
  if (!reqOk || a?.severity !== "ranked_down") return [false, `designLifeAssessment ${JSON.stringify(a)}`];
  const list = cards(result);
  const bad = badCard(list);
  return [bad === null && list.length > 0, `${bad ?? "no cards"}; cards ${describeCards(list)}`];
}
