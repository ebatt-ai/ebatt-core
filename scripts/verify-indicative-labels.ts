/**
 * EBATT-812 §8.A runtime acceptance, browser-free: uncited duty, VAT/GST and customs-clearance
 * lines carry the indicative label, the cited NZ lines do not, and the arithmetic is unchanged.
 *
 *   RA-812a  POST /api/v1/logistics/calculate (FIXTURE session) VRLA, 100 units, CN→NZ, freight
 *            3000, CIF 50000 → 200; taxRatePercent 15; VAT/GST exactly "15% on CIF + duty (NZ)"
 *            with no " (indicative)"; Import Duty exactly "0% on CIF value (HS 8507.20, NZ)
 *            (basis indicative)" with no " (indicative)"; Customs Clearance exactly
 *            "Flat fee per shipment (indicative)" with the label.
 *   RA-812b  The same body to US → 200; Import Duty "3.5% (indicative) on FOB value (HS
 *            8507.20, US)", VAT/GST "0% (indicative) on CIF + duty (US)", Customs Clearance
 *            "Flat fee per shipment (indicative)", all three labelled; Terminal Handling and
 *            Hazmat Surcharge carry no label (the K2.4 scope boundary).
 *   RA-812c  The same body to BR (unsupported) → 200; Import Duty and VAT/GST are exactly
 *            "Not available for BR. Consult a customs broker." and carry no label; Customs
 *            Clearance carries it.
 *   RA-812d  The arithmetic from RA-812a/b: NZ VAT/GST 7500 and Import Duty 0; US Import Duty
 *            1623.13 and VAT/GST 0. Reads a's and b's responses; makes no request.
 *   RA-812e  RA-812b's body with no cookie → 401, so the 200s above are the authenticated answer.
 *
 * Needs the FIXTURE session from shared leg 0300 (scripts/seed-design-studio-e2e.ts); seeds
 * nothing, writes nothing. Four requests (a, b, c authenticated; e unauthenticated); d reuses a
 * and b. Usage: BASE_URL=http://localhost:8788 npm run verify -- indicative-labels
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_URL = `${BASE_URL}/api/v1/logistics/calculate`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const BODY_SLICE = 200;
const INDICATIVE = " (indicative)";
const NZ_VAT = "15% on CIF + duty (NZ)";
const NZ_DUTY = "0% on CIF value (HS 8507.20, NZ) (basis indicative)";
const US_DUTY = "3.5% (indicative) on FOB value (HS 8507.20, US)";
const US_VAT = "0% (indicative) on CIF + duty (US)";
const CLEARANCE = "Flat fee per shipment (indicative)";
const BR_NOT_AVAILABLE = "Not available for BR. Consult a customs broker.";
const NZ_VAT_USD = 7500;
const NZ_DUTY_USD = 0;
const US_DUTY_USD = 1623.13;
const US_VAT_USD = 0;

interface LineItem {
  component: string;
  amount: number;
  description: string;
}
interface Calculated {
  landedCost?: { lineItems?: LineItem[]; taxRatePercent?: number };
}

/** The calculate body: VRLA, 100 units, CN origin, freight 3000, CIF 50000. */
function body(destinationCountry: string): Record<string, unknown> {
  return {
    chemistry: "VRLA",
    batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
    batteryWeightKg: 25,
    quantity: 100,
    originCountry: "CN",
    destinationCountry,
    baseFreightUsd: 3000,
    cifValueUsd: 50000,
  };
}

/** One POST to the calculate route; no retries. */
async function post(
  payload: Record<string, unknown>,
  cookie: string | null,
): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await probeFetch(
    CALCULATE_URL,
    { method: "POST", headers, body: JSON.stringify(payload) },
    { retries: 0, label: "EBATT-812 POST logistics/calculate" },
  );
  return { status: res.status, text: res.text };
}

/** A POST whose transport failure becomes a leg detail instead of aborting the probe. */
async function safePost(
  payload: Record<string, unknown>,
  cookie: string | null,
): Promise<Calculated | string> {
  let reply: { status: number; text: string };
  try {
    reply = await post(payload, cookie);
  } catch (err: unknown) {
    return `calculate request failed: ${errorText(err)}`;
  }
  if (reply.status !== HTTP_OK) {
    return `calculate status ${reply.status}: ${reply.text.slice(0, BODY_SLICE)}`;
  }
  const env = JSON.parse(reply.text) as { result?: Calculated };
  const result = env.result;
  if (!result || !Array.isArray(result.landedCost?.lineItems)) {
    return "reply has no result.landedCost.lineItems";
  }
  return result;
}

/** The named line item, or the detail that it is missing. */
function itemOf(c: Calculated, name: string): LineItem | string {
  const item = c.landedCost?.lineItems?.find((li) => li.component === name);
  return item ?? `no ${name} line item`;
}

/** A description that must (or must not) carry the indicative label. */
function described(
  c: Calculated,
  name: string,
  expected: string,
  labelled: boolean,
): LegVerdict {
  const item = itemOf(c, name);
  if (typeof item === "string") return item;
  if (item.description !== expected) {
    return `${name} description ${JSON.stringify(item.description)} (want ${JSON.stringify(expected)})`;
  }
  if (labelled !== item.description.includes(INDICATIVE)) {
    return `${name} description ${JSON.stringify(item.description)} is ${labelled ? "not" : "unexpectedly"} labelled`;
  }
  return null;
}

/** RA-812a: the cited NZ destination keeps its VAT and duty unlabelled. */
function nzCited(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  if (c.landedCost?.taxRatePercent !== 15) {
    return `taxRatePercent ${String(c.landedCost?.taxRatePercent)} (want 15)`;
  }
  return (
    described(c, "VAT/GST", NZ_VAT, false) ??
    described(c, "Import Duty", NZ_DUTY, false) ??
    described(c, "Customs Clearance", CLEARANCE, true)
  );
}

/** RA-812b: the uncited US destination labels duty, VAT and clearance only. */
function usUncited(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const rates =
    described(c, "Import Duty", US_DUTY, true) ??
    described(c, "VAT/GST", US_VAT, true) ??
    described(c, "Customs Clearance", CLEARANCE, true);
  if (rates) return rates;
  for (const name of ["Terminal Handling", "Hazmat Surcharge"]) {
    const item = itemOf(c, name);
    if (typeof item === "string") return item;
    if (item.description.includes(INDICATIVE)) {
      return `${name} description ${JSON.stringify(item.description)} gained the label (K2.4 scope boundary)`;
    }
  }
  return null;
}

/** RA-812c: an unsupported destination stays honest. */
function unsupported(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  for (const name of ["Import Duty", "VAT/GST"]) {
    const item = itemOf(c, name);
    if (typeof item === "string") return item;
    if (item.description !== BR_NOT_AVAILABLE) {
      return `${name} description ${JSON.stringify(item.description)} (want ${JSON.stringify(BR_NOT_AVAILABLE)})`;
    }
    if (item.description.includes(INDICATIVE)) {
      return `${name} description ${JSON.stringify(item.description)} gained a rate label`;
    }
  }
  const clearance = itemOf(c, "Customs Clearance");
  if (typeof clearance === "string") return clearance;
  return clearance.description.includes(INDICATIVE)
    ? null
    : `Customs Clearance description ${JSON.stringify(clearance.description)} lost the label`;
}

/** RA-812d: the labelling moved no amount. */
function amountsUnchanged(
  nz: Calculated | string,
  us: Calculated | string,
): LegVerdict {
  if (typeof nz === "string") return `NZ: ${nz}`;
  if (typeof us === "string") return `US: ${us}`;
  const checks: Array<[Calculated, string, number]> = [
    [nz, "VAT/GST", NZ_VAT_USD],
    [nz, "Import Duty", NZ_DUTY_USD],
    [us, "Import Duty", US_DUTY_USD],
    [us, "VAT/GST", US_VAT_USD],
  ];
  for (const [result, name, amount] of checks) {
    const item = itemOf(result, name);
    if (typeof item === "string") return item;
    if (item.amount !== amount) return `${name} amount ${item.amount} (want ${amount})`;
  }
  return null;
}

const probe = createProbe("[§8.A] EBATT-812 indicative labels");

async function main(): Promise<void> {
  const nzBody = body("NZ");
  const usBody = body("US");
  const nz = await safePost(nzBody, COOKIE);
  const us = await safePost(usBody, COOKIE);

  await probe.leg("812a", async () => nzCited(nz));
  await probe.leg("812b", async () => usUncited(us));
  await probe.leg("812c", async () => unsupported(await safePost(body("BR"), COOKIE)));
  await probe.leg("812d", async () => amountsUnchanged(nz, us));

  await probe.leg("812e", async () => {
    const r = await post(usBody, null);
    return r.status === HTTP_UNAUTHORIZED
      ? null
      : `no-cookie status ${r.status} (want ${HTTP_UNAUTHORIZED})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("812-main", errorText(err));
  probe.finish();
});
