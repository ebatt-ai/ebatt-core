/**
 * EBATT-BUGFIX-3441 §8.A runtime acceptance, browser-free: landed-cost duty and VAT for the
 * EU, GB, an EU member state and a country outside the rate table.
 *
 *   RA-3441a  POST /api/v1/logistics/calculate (FIXTURE session) VRLA, 40 units, CN origin,
 *             freight 2000, CIF 12500 → EU: dutyRatePercent 3.7; Import Duty 462.50 with the
 *             exact "3.7% (indicative) on CIF value (HS 8507.20, EU) (basis indicative)" text;
 *             VAT/GST 2722.13 with "21% (indicative) on CIF + duty (EU)"; total a number.
 *   RA-3441b  The same body to GB and UK: both duty 250 and VAT 2550, and GB's amounts equal
 *             the UK row's (GB resolves to UK).
 *   RA-3441c  The same body to DE: duty 462.50 (the EU row); VAT/GST amount null with
 *             "Not available for DE. Consult a customs broker."; total null and
 *             estimatedSubtotalUsd a number (a partial total, never a 0% line).
 *   RA-3441d  The same body to CA: duty and VAT/GST amounts null, both descriptions
 *             "Not available for CA. Consult a customs broker."; total null.
 *   RA-3441e  The same body to JP: duty amount 0 (a real 0%), dutyRatePercent 0, total a
 *             number (the genuine Free rate is not treated as unknown).
 *   RA-3441f  The same POST with no cookie → 401, so the 200s above are the authenticated answer.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds
 * nothing, writes nothing. Six authenticated POSTs (a, b×2, c, d, e) plus one unauthenticated,
 * against the route's 20/min/user limit.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- landed-cost-countries
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_URL = `${BASE_URL}/api/v1/logistics/calculate`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const BODY_SLICE = 200;

/** The issue's shipment: VRLA, 40 units, CN origin, freight 2000, CIF 12500. */
const BODY = {
  chemistry: "VRLA",
  batteryDimensions: { lengthMm: 500, widthMm: 200, heightMm: 250 },
  batteryWeightKg: 50,
  quantity: 40,
  originCountry: "CN",
  baseFreightUsd: 2000,
  cifValueUsd: 12500,
} as const;

const EU_DUTY_PERCENT = 3.7;
const EU_DUTY_USD = 462.5;
const EU_VAT_USD = 2722.13;
const UK_DUTY_USD = 250;
const UK_VAT_USD = 2550;
const JP_VAT_USD = 1250;
const EU_DUTY_TEXT =
  "3.7% (indicative) on CIF value (HS 8507.20, EU) (basis indicative)";
const EU_VAT_TEXT = "21% (indicative) on CIF + duty (EU)";
const DE_NOT_AVAILABLE = "Not available for DE. Consult a customs broker.";
const CA_NOT_AVAILABLE = "Not available for CA. Consult a customs broker.";

interface LineItem {
  component: string;
  amount: number | null;
  description: string;
}
interface LandedCost {
  lineItems: LineItem[];
  totalLandedCostUsd: number | null;
  estimatedSubtotalUsd: number;
  dutyRatePercent: number;
}
interface Calculated {
  landedCost: LandedCost;
}

/** The calculate body for one destination. */
function body(destinationCountry: string): Record<string, unknown> {
  return { ...BODY, destinationCountry };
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
    { retries: 0, label: "EBATT-BUGFIX-3441 POST logistics/calculate" },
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
  const env = JSON.parse(reply.text) as { result?: { landedCost?: LandedCost } };
  const landed = env.result?.landedCost;
  if (!landed || !Array.isArray(landed.lineItems) || typeof landed.dutyRatePercent !== "number") {
    return "reply has no result.landedCost with lineItems and dutyRatePercent";
  }
  return { landedCost: landed };
}

/** The named line item, or the detail that it is missing. */
function itemOf(c: Calculated, name: string): LineItem | string {
  const item = c.landedCost.lineItems.find((li) => li.component === name);
  return item ?? `no ${name} line item`;
}

/** RA-3441a: the EU formula and its exact line text. */
function euPriced(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  if (c.landedCost.dutyRatePercent !== EU_DUTY_PERCENT) {
    return `dutyRatePercent ${String(c.landedCost.dutyRatePercent)} (want ${EU_DUTY_PERCENT})`;
  }
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  if (duty.amount !== EU_DUTY_USD) return `EU Import Duty ${String(duty.amount)} (want ${EU_DUTY_USD})`;
  if (duty.description !== EU_DUTY_TEXT) {
    return `EU duty description ${JSON.stringify(duty.description)} (want ${JSON.stringify(EU_DUTY_TEXT)})`;
  }
  const vat = itemOf(c, "VAT/GST");
  if (typeof vat === "string") return vat;
  if (vat.amount !== EU_VAT_USD) return `EU VAT ${String(vat.amount)} (want ${EU_VAT_USD})`;
  if (vat.description !== EU_VAT_TEXT) {
    return `EU VAT description ${JSON.stringify(vat.description)} (want ${JSON.stringify(EU_VAT_TEXT)})`;
  }
  return typeof c.landedCost.totalLandedCostUsd === "number"
    ? null
    : `EU total ${String(c.landedCost.totalLandedCostUsd)} is not a number`;
}

/** RA-3441b: GB resolves to the UK row, so the amounts match UK. */
function gbIsUk(gb: Calculated | string, uk: Calculated | string): LegVerdict {
  if (typeof gb === "string") return `GB reply: ${gb}`;
  if (typeof uk === "string") return `UK reply: ${uk}`;
  const gbDuty = itemOf(gb, "Import Duty");
  if (typeof gbDuty === "string") return `GB ${gbDuty}`;
  const ukDuty = itemOf(uk, "Import Duty");
  if (typeof ukDuty === "string") return `UK ${ukDuty}`;
  const gbVat = itemOf(gb, "VAT/GST");
  if (typeof gbVat === "string") return `GB ${gbVat}`;
  const ukVat = itemOf(uk, "VAT/GST");
  if (typeof ukVat === "string") return `UK ${ukVat}`;
  if (gbDuty.amount !== UK_DUTY_USD) return `GB duty ${String(gbDuty.amount)} (want ${UK_DUTY_USD})`;
  if (ukDuty.amount !== UK_DUTY_USD) return `UK duty ${String(ukDuty.amount)} (want ${UK_DUTY_USD})`;
  if (gbVat.amount !== UK_VAT_USD) return `GB VAT ${String(gbVat.amount)} (want ${UK_VAT_USD})`;
  if (ukVat.amount !== UK_VAT_USD) return `UK VAT ${String(ukVat.amount)} (want ${UK_VAT_USD})`;
  return gbDuty.amount === ukDuty.amount && gbVat.amount === ukVat.amount
    ? null
    : "GB amounts do not equal UK's";
}

/** RA-3441c: DE gets the EU duty but its VAT is unavailable, so the total is partial. */
function dePartial(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  if (duty.amount !== EU_DUTY_USD) return `DE Import Duty ${String(duty.amount)} (want ${EU_DUTY_USD})`;
  const vat = itemOf(c, "VAT/GST");
  if (typeof vat === "string") return vat;
  if (vat.amount !== null) return `DE VAT amount ${String(vat.amount)} (want null)`;
  if (vat.description !== DE_NOT_AVAILABLE) {
    return `DE VAT description ${JSON.stringify(vat.description)} (want ${JSON.stringify(DE_NOT_AVAILABLE)})`;
  }
  if (c.landedCost.totalLandedCostUsd !== null) {
    return `DE total ${String(c.landedCost.totalLandedCostUsd)} (want null)`;
  }
  return typeof c.landedCost.estimatedSubtotalUsd === "number"
    ? null
    : `DE estimatedSubtotalUsd ${String(c.landedCost.estimatedSubtotalUsd)} is not a number`;
}

/** RA-3441d: CA has no duty and no VAT, and no total. */
function caUnavailable(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  for (const name of ["Import Duty", "VAT/GST"]) {
    const item = itemOf(c, name);
    if (typeof item === "string") return item;
    if (item.amount !== null) return `CA ${name} amount ${String(item.amount)} (want null)`;
    if (item.description !== CA_NOT_AVAILABLE) {
      return `CA ${name} description ${JSON.stringify(item.description)} (want ${JSON.stringify(CA_NOT_AVAILABLE)})`;
    }
  }
  return c.landedCost.totalLandedCostUsd === null
    ? null
    : `CA total ${String(c.landedCost.totalLandedCostUsd)} (want null)`;
}

/** RA-3441e: JP's Free rate is a real 0%, not an unknown rate. */
function jpFree(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  if (duty.amount !== 0) return `JP Import Duty ${String(duty.amount)} (want 0)`;
  if (c.landedCost.dutyRatePercent !== 0) {
    return `JP dutyRatePercent ${String(c.landedCost.dutyRatePercent)} (want 0)`;
  }
  const vat = itemOf(c, "VAT/GST");
  if (typeof vat === "string") return vat;
  if (vat.amount !== JP_VAT_USD) return `JP VAT ${String(vat.amount)} (want ${JP_VAT_USD})`;
  return typeof c.landedCost.totalLandedCostUsd === "number"
    ? null
    : `JP total ${String(c.landedCost.totalLandedCostUsd)} is not a number`;
}

const probe = createProbe("[§8.A] EBATT-BUGFIX-3441 landed-cost countries");

async function main(): Promise<void> {
  const eu = await safePost(body("EU"), COOKIE);
  const gb = await safePost(body("GB"), COOKIE);
  const uk = await safePost(body("UK"), COOKIE);
  const de = await safePost(body("DE"), COOKIE);
  const ca = await safePost(body("CA"), COOKIE);
  const jp = await safePost(body("JP"), COOKIE);

  await probe.leg("3441a", async () => euPriced(eu));
  await probe.leg("3441b", async () => gbIsUk(gb, uk));
  await probe.leg("3441c", async () => dePartial(de));
  await probe.leg("3441d", async () => caUnavailable(ca));
  await probe.leg("3441e", async () => jpFree(jp));

  await probe.leg("3441f", async () => {
    const r = await post(body("EU"), null);
    return r.status === HTTP_UNAUTHORIZED
      ? null
      : `no-cookie status ${r.status} (want ${HTTP_UNAUTHORIZED})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("3441-main", errorText(err));
  probe.finish();
});
