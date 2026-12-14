/**
 * EBATT-643/649 §8.A Runtime Acceptance — NZ landed-cost rates, 15 % GST and
 * the lead-acid HS 8507.20 duty row.
 *
 * Browser-free, creates nothing. Runs against a real opennext/workerd preview
 * (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- mt-bf6-nz-rates
 *
 * Legs:
 *   RA-643a  VRLA CN → NZ, CIF 50 000: HS 8507.20, Free duty ($0), 15 % GST ($7 500),
 *            description "0% on CIF value (HS 8507.20, NZ) (basis indicative)" and no "not available".
 *   RA-643b  LiFePO4 CN → NZ, CIF 100 000: HS 8507.60, 0 % duty, 15 % GST ($15 000),
 *            description "0% on CIF value (HS 8507.60, NZ) (basis indicative)".
 *   RA-643c  NiCd CN → NZ, CIF 10 000: HS 8507.30, 15 % GST ($1 500).
 *   RA-643d  VRLA CN → BR (control): 0 % tax and the "not available" duty text.
 *   RA-649a  VRLA CN → AU, CIF 50 000: HS 8507.20, 5 % duty ($2 500), 10 % GST ($5 250),
 *            description "5% (indicative) on CIF value (HS 8507.20, AU) (basis indicative)".
 *   RA-649b  VLA CN → NZ, CIF 10 000: HS 8507.20, Free duty, no rate-indicative label.
 *   RA-649c  VRLA CN → US, CIF 50 000: HS 8507.20, 3.5 % duty ($1 623.13) on the FOB goods value, labelled.
 *   RA-1824a  NiCd CN → UK, CIF 10 000: HS 8507.30, 0 % duty, description
 *            "0% (indicative) on CIF value (HS 8507.30, UK) (basis indicative)".
 *
 * Seed: every leg consumes E2E_SESSION_COOKIE from leg 0300
 * (scripts/seed-runtime-acceptance-e2e.ts); unset means 401 and every leg FAILs.
 *
 * Writes nothing: POST /api/v1/logistics/calculate reads and writes no D1 row.
 * Eight requests against the route's 20/min/user limit. Expectations are literals
 * from the spec, never imported from src/lib/logistics, so a table regression
 * cannot move them.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

type Outcome = [boolean, string];
type Reply = { status: number; json: Record<string, unknown> | null; parseError: string | null };
type Record_ = Record<string, unknown>;

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const JSON_HEADERS = { "content-type": "application/json" };

const CALCULATE = "/api/v1/logistics/calculate";
const STATUS_OK = 200;

const ORIGIN_COUNTRY = "CN";
const NZ = "NZ";
const AU = "AU";
const US = "US";
const UK = "UK";
const BR = "BR";
const BASE_FREIGHT_USD = 3000;
const BATTERY_WEIGHT_KG = 30;
const QUANTITY = 10;
const BATTERY_DIMENSIONS = { lengthMm: 300, widthMm: 170, heightMm: 220 };

const HS_LEAD_ACID = "8507.20";
const HS_NICD = "8507.30";
const HS_LITHIUM = "8507.60";

const NZ_GST_PERCENT = 15;
const NZ_FREE_DUTY_PERCENT = 0;
const AU_DUTY_PERCENT = 5;
const US_DUTY_PERCENT = 3.5;
const BR_TAX_PERCENT = 0;

const VRLA_CIF_USD = 50000;
const VRLA_DUTY_USD = 0;
const VRLA_VAT_USD = 7500;
const AU_DUTY_USD = 2500, AU_GST_USD = 5250, US_DUTY_USD = 1623.13;
const VLA_CIF_USD = 10000, LIFEPO4_CIF_USD = 100000, LIFEPO4_VAT_USD = 15000;
const NICD_CIF_USD = 10000, NICD_VAT_USD = 1500;
const UK_NICD_DUTY_PERCENT = 0;
const UK_NICD_CIF_USD = 10000;

const VRLA_NZ_DUTY_DESCRIPTION = "0% on CIF value (HS 8507.20, NZ) (basis indicative)";
const VRLA_AU_DUTY_DESCRIPTION = "5% (indicative) on CIF value (HS 8507.20, AU) (basis indicative)";
const VRLA_US_DUTY_DESCRIPTION = "3.5% (indicative) on FOB value (HS 8507.20, US)";
const UK_NICD_DUTY_DESCRIPTION = "0% (indicative) on CIF value (HS 8507.30, UK) (basis indicative)";
const LIFEPO4_DUTY_DESCRIPTION = "0% on CIF value (HS 8507.60, NZ) (basis indicative)";
const INDICATIVE = "(indicative)";
const NOT_AVAILABLE = "Not available";

/** Request body shared by every leg; only chemistry, destination and CIF differ. */
function body(chemistry: string, destinationCountry: string, cifValueUsd: number): Record_ {
  return {
    chemistry, batteryDimensions: BATTERY_DIMENSIONS, batteryWeightKg: BATTERY_WEIGHT_KG,
    quantity: QUANTITY, originCountry: ORIGIN_COUNTRY, destinationCountry,
    baseFreightUsd: BASE_FREIGHT_USD, cifValueUsd,
  };
}

function asRecord(value: unknown): Record_ | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : null;
}

/** One request; a redirect is reported, never followed; never retried. */
async function call(label: string, payload: Record_): Promise<Reply> {
  const res = await probeFetch(
    `${BASE_URL}${CALCULATE}`,
    {
      method: "POST",
      headers: { ...JSON_HEADERS, cookie: COOKIE },
      body: JSON.stringify(payload),
      redirect: "manual",
    },
    { retries: 0, label: `mt-bf6 ${label}` },
  );
  let json: Record_ | null = null;
  let parseError: string | null = null;
  try {
    json = JSON.parse(res.text) as Record_;
  } catch (err) {
    // Recorded as this leg's failure detail, never a silent null.
    parseError = String(err);
  }
  return { status: res.status, json, parseError };
}

/** The `result.landedCost` object, or the reason this leg cannot assert on it. */
function landedOf(r: Reply): { landed: Record_ | null; error: string } {
  if (r.status !== STATUS_OK) return { landed: null, error: `status ${r.status}` };
  if (r.parseError !== null) return { landed: null, error: `invalid JSON (${r.parseError})` };
  if (r.json?.success !== true) return { landed: null, error: `success ${String(r.json?.success)}` };
  const result = asRecord(r.json.result);
  const landed = asRecord(result?.landedCost);
  if (landed === null) return { landed: null, error: "result.landedCost missing" };
  return { landed, error: "" };
}

/** Find one named landed-cost line item. */
function lineItem(landed: Record_, component: string): Record_ | null {
  const items = landed.lineItems;
  if (!Array.isArray(items)) return null;
  return items.map(asRecord).find((item) => item?.component === component) ?? null;
}

/** Every line description exists and none of them claims the rate is unavailable. */
function hasNoNotAvailableText(landed: Record_): boolean {
  const items = landed.lineItems;
  if (!Array.isArray(items)) return false;
  return items.every((raw) => {
    const item = asRecord(raw);
    return typeof item?.description === "string" && !item.description.includes(NOT_AVAILABLE);
  });
}

const failures: string[] = [];

/** Runs one leg; a throw is that leg's FAIL, and later legs still run. */
async function leg(name: string, run: () => Promise<Outcome>): Promise<void> {
  let ok = false;
  let detail: string;
  try {
    [ok, detail] = await run();
  } catch (err) {
    detail = `transport error — ${String(err)}`;
  }
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name.split(" ")[0]);
}

function observed(r: Reply, landed: Record_, duty: Record_ | null, vat: Record_ | null): string {
  return (
    `status ${r.status}, hsCode ${String(landed.hsCode)}, ` +
    `duty ${String(landed.dutyRatePercent)}%, tax ${String(landed.taxRatePercent)}%, ` +
    `duty $${String(duty?.amount)}, VAT $${String(vat?.amount)}`
  );
}

interface LeadAcidExpectation {
  dutyPercent: number;
  dutyUsd?: number;
  taxPercent?: number;
  vatUsd?: number;
  description?: string;
  indicative: boolean;
  noNotAvailable?: boolean;
}

/** Builds one HS 8507.20 leg: expected duty/GST plus the exact duty label. */
function leadAcid(
  callLabel: string,
  chemistry: string,
  country: string,
  cifValueUsd: number,
  expected: LeadAcidExpectation,
): () => Promise<Outcome> {
  return async (): Promise<Outcome> => {
    const r = await call(callLabel, body(chemistry, country, cifValueUsd));
    const { landed, error } = landedOf(r);
    if (landed === null) return [false, error];
    const duty = lineItem(landed, "Import Duty");
    const vat = lineItem(landed, "VAT/GST");
    const description = typeof duty?.description === "string" ? duty.description : "";
    const ok =
      landed.hsCode === HS_LEAD_ACID &&
      landed.dutyRatePercent === expected.dutyPercent &&
      typeof duty?.description === "string" &&
      (expected.dutyUsd === undefined || duty?.amount === expected.dutyUsd) &&
      (expected.taxPercent === undefined || landed.taxRatePercent === expected.taxPercent) &&
      (expected.vatUsd === undefined || vat?.amount === expected.vatUsd) &&
      (expected.description === undefined || description === expected.description) &&
      description.includes(INDICATIVE) === expected.indicative &&
      (expected.noNotAvailable !== true || hasNoNotAvailableText(landed));
    return [ok, `${observed(r, landed, duty, vat)}, duty text ${JSON.stringify(description)}`];
  };
}

async function lithiumNz(): Promise<Outcome> {
  const r = await call("b", body("LiFePO4", NZ, LIFEPO4_CIF_USD));
  const { landed, error } = landedOf(r);
  if (landed === null) return [false, error];
  const duty = lineItem(landed, "Import Duty");
  const vat = lineItem(landed, "VAT/GST");
  const ok =
    landed.hsCode === HS_LITHIUM &&
    landed.dutyRatePercent === NZ_FREE_DUTY_PERCENT &&
    landed.taxRatePercent === NZ_GST_PERCENT &&
    duty?.description === LIFEPO4_DUTY_DESCRIPTION &&
    vat?.amount === LIFEPO4_VAT_USD;
  return [ok, `${observed(r, landed, duty, vat)}, duty text ${JSON.stringify(duty?.description)}`];
}

async function nicdNz(): Promise<Outcome> {
  const r = await call("c", body("NiCd", NZ, NICD_CIF_USD));
  const { landed, error } = landedOf(r);
  if (landed === null) return [false, error];
  const duty = lineItem(landed, "Import Duty");
  const vat = lineItem(landed, "VAT/GST");
  const ok =
    landed.hsCode === HS_NICD &&
    landed.taxRatePercent === NZ_GST_PERCENT &&
    vat?.amount === NICD_VAT_USD;
  return [ok, observed(r, landed, duty, vat)];
}

async function nicdUk(): Promise<Outcome> {
  const r = await call("h", body("NiCd", UK, UK_NICD_CIF_USD));
  const { landed, error } = landedOf(r);
  if (landed === null) return [false, error];
  const duty = lineItem(landed, "Import Duty");
  const vat = lineItem(landed, "VAT/GST");
  const ok =
    landed.hsCode === HS_NICD &&
    landed.dutyRatePercent === UK_NICD_DUTY_PERCENT &&
    duty?.amount === 0 &&
    duty?.description === UK_NICD_DUTY_DESCRIPTION;
  return [ok, `${observed(r, landed, duty, vat)}, duty text ${JSON.stringify(duty?.description)}`];
}

async function unsupportedControl(): Promise<Outcome> {
  const r = await call("d", body("VRLA", BR, VRLA_CIF_USD));
  const { landed, error } = landedOf(r);
  if (landed === null) return [false, error];
  const duty = lineItem(landed, "Import Duty");
  const dutyDescription = typeof duty?.description === "string" ? duty.description : "";
  const ok =
    landed.taxRatePercent === BR_TAX_PERCENT && dutyDescription.includes(NOT_AVAILABLE);
  return [ok, `${observed(r, landed, duty, lineItem(landed, "VAT/GST"))}, duty text ${JSON.stringify(dutyDescription)}`];
}

async function main(): Promise<void> {
  console.log(`EBATT-643/649 §8.A NZ landed-cost probe against ${BASE_URL}`);
  if (SESSION === "") {
    console.log("note: E2E_SESSION_COOKIE unset (leg 0300) — authenticated legs will FAIL");
  }

  await leg(
    "RA-643a VRLA CN→NZ is HS 8507.20, Free duty and 15% GST ($7 500)",
    leadAcid("a", "VRLA", NZ, VRLA_CIF_USD, {
      dutyPercent: NZ_FREE_DUTY_PERCENT, dutyUsd: VRLA_DUTY_USD, taxPercent: NZ_GST_PERCENT,
      vatUsd: VRLA_VAT_USD, description: VRLA_NZ_DUTY_DESCRIPTION,
      indicative: false, noNotAvailable: true,
    }),
  );
  await leg("RA-643b LiFePO4 CN→NZ has 0% duty and 15% GST ($15 000)", lithiumNz);
  await leg("RA-643c NiCd CN→NZ has HS 8507.30 and 15% GST ($1 500)", nicdNz);
  await leg("RA-643d VRLA CN→BR stays unsupported (0% tax, not available)", unsupportedControl);
  await leg(
    "RA-649a VRLA CN→AU is HS 8507.20, 5% duty ($2 500) labelled indicative",
    leadAcid("e", "VRLA", AU, VRLA_CIF_USD, {
      dutyPercent: AU_DUTY_PERCENT, dutyUsd: AU_DUTY_USD, vatUsd: AU_GST_USD,
      description: VRLA_AU_DUTY_DESCRIPTION, indicative: true,
    }),
  );
  await leg(
    "RA-649b VLA CN→NZ is HS 8507.20, Free duty, no rate-indicative label",
    leadAcid("f", "VLA", NZ, VLA_CIF_USD, {
      dutyPercent: NZ_FREE_DUTY_PERCENT, indicative: false,
    }),
  );
  await leg(
    "RA-649c VRLA CN→US is HS 8507.20, 3.5% duty ($1 623.13) on the FOB goods value, labelled indicative",
    leadAcid("g", "VRLA", US, VRLA_CIF_USD, {
      dutyPercent: US_DUTY_PERCENT, dutyUsd: US_DUTY_USD,
      description: VRLA_US_DUTY_DESCRIPTION, indicative: true,
    }),
  );
  await leg("RA-1824a NiCd CN→UK has 0% duty and keeps the indicative label", nicdUk);

  if (failures.length > 0) {
    console.error(`EBATT-643/649 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-643/649 §8.A: all legs passed (RA-643a–d, RA-649a–c, RA-1824a)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
