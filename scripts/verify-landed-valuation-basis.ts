/**
 * EBATT-809 §8.A runtime acceptance, browser-free: import duty follows the destination's
 * valuation basis and the goods value can come from an accepted reply's price.
 *
 *   RA-809a  POST /api/v1/logistics/calculate (FIXTURE session) VRLA, CN→US, freight 8000,
 *            goodsValueUsd 90450 → 200; Import Duty 3165.75 and its description reads
 *            "on FOB value (HS 8507.20, US)" with no basis-indicative label; the Goods Value
 *            text states that the CIF is goods + freight + fuel surcharge + insurance.
 *   RA-809b  The same body to EU → 200; Import Duty 3700.00 on the CIF value, the line is
 *            labelled " (basis indicative)" because the EU basis is not cited.
 *   RA-809c  The duty bases derived from amount / (rate / 100), rounded to the cent, are exactly
 *            90450 (US) and 100000 (EU); their difference is 9550 = freight 8000 + fuel
 *            surcharge 1200 + marine insurance 350. A FOB destination taxes goods only.
 *   RA-809d  A legacy CIF body (cifValueUsd 100000, freight 8000, CN→US) → 200; Goods Value
 *            90450 with "assumed to include the fuel surcharge", Import Duty 3165.75.
 *   RA-809e  The same POST with no cookie → 401, so the 200s above are the authenticated answer.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds
 * nothing, writes nothing. Three authenticated POSTs (a, b, d) plus one unauthenticated.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- landed-valuation-basis
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";

const GOODS_VALUE_USD = 90450;
const CIF_VALUE_USD = 100000;
const BASE_FREIGHT_USD = 8000;
/** US 8507.20 duty 3.5 % of goods 90450. */
const US_DUTY_USD = 3165.75;
/** EU 8507.20 duty 3.7 % of the derived CIF 100000. */
const EU_DUTY_USD = 3700;
/** Fuel surcharge 8000 × 15 % = 1200 and marine insurance 100000 × 0.35 % = 350. */
const FUEL_USD = 1200;
const INSURANCE_USD = 350;
/** The two duty bases differ by freight + fuel surcharge + marine insurance. */
const BASE_GAP_USD = BASE_FREIGHT_USD + FUEL_USD + INSURANCE_USD;
const GOODS_TEXT =
  "Goods value as supplied; CIF = goods + base freight + fuel surcharge + marine insurance";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_URL = `${BASE_URL}/api/v1/logistics/calculate`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const BODY_SLICE = 200;

interface LineItem {
  component: string;
  amount: number;
  description: string;
}
interface LandedCost {
  lineItems: LineItem[];
  totalLandedCostUsd: number;
  dutyRatePercent: number;
}
interface Calculated {
  landedCost: LandedCost;
}

/** The calculate body: VRLA, 100 units, CN origin, with whichever valuation anchor is given. */
function body(destinationCountry: string, anchor: Record<string, number>): Record<string, unknown> {
  return {
    chemistry: "VRLA",
    batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
    batteryWeightKg: 25,
    quantity: 100,
    originCountry: "CN",
    destinationCountry,
    baseFreightUsd: BASE_FREIGHT_USD,
    ...anchor,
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
    { retries: 0, label: "EBATT-809 POST logistics/calculate" },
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

/** A derived duty base to the cent, or the detail that the rate/amount is unusable. */
function derivedBase(c: Calculated): number | string {
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  const rate = c.landedCost.dutyRatePercent;
  if (!Number.isFinite(rate) || rate <= 0) return `dutyRatePercent ${String(rate)} is not positive`;
  return Math.round((duty.amount / (rate / 100)) * 100) / 100;
}

/** RA-809a: US duty is 3.5 % of the goods value, and the line names the FOB basis. */
function fobDuty(c: Calculated): LegVerdict {
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  if (duty.amount !== US_DUTY_USD) return `US Import Duty ${duty.amount} (want ${US_DUTY_USD})`;
  if (!duty.description.includes("on FOB value (HS 8507.20, US)")) {
    return `US duty description ${JSON.stringify(duty.description)} does not name the FOB basis`;
  }
  if (duty.description.includes("basis indicative")) {
    return `US duty description ${JSON.stringify(duty.description)} carries a basis label (US is cited)`;
  }
  const goods = itemOf(c, "Goods Value");
  if (typeof goods === "string") return goods;
  if (goods.amount !== GOODS_VALUE_USD) {
    return `Goods Value ${goods.amount} (want ${GOODS_VALUE_USD})`;
  }
  return goods.description === GOODS_TEXT
    ? null
    : `Goods Value description ${JSON.stringify(goods.description)} (want ${JSON.stringify(GOODS_TEXT)})`;
}

/** RA-809b: EU duty is 3.7 % of the derived CIF, labelled basis indicative. */
function cifDuty(c: Calculated): LegVerdict {
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  if (duty.amount !== EU_DUTY_USD) return `EU Import Duty ${duty.amount} (want ${EU_DUTY_USD})`;
  if (!duty.description.includes("on CIF value")) {
    return `EU duty description ${JSON.stringify(duty.description)} does not name the CIF basis`;
  }
  return duty.description.includes("basis indicative")
    ? null
    : `EU duty description ${JSON.stringify(duty.description)} is not labelled basis indicative`;
}

/** RA-809c: the two duty bases are exactly 90450 and 100000, 9550 apart. */
function basisGap(us: Calculated | string, eu: Calculated | string): LegVerdict {
  if (typeof us === "string") return `US reply: ${us}`;
  if (typeof eu === "string") return `EU reply: ${eu}`;
  const usBase = derivedBase(us);
  if (typeof usBase === "string") return `US ${usBase}`;
  const euBase = derivedBase(eu);
  if (typeof euBase === "string") return `EU ${euBase}`;
  if (usBase !== GOODS_VALUE_USD) return `US duty base ${usBase} (want ${GOODS_VALUE_USD})`;
  if (euBase !== CIF_VALUE_USD) return `EU duty base ${euBase} (want ${CIF_VALUE_USD})`;
  const fuel = itemOf(us, "Fuel Surcharge");
  if (typeof fuel === "string") return fuel;
  const insurance = itemOf(us, "Marine Insurance");
  if (typeof insurance === "string") return insurance;
  const parts = Math.round((fuel.amount + insurance.amount) * 100) / 100;
  if (parts !== FUEL_USD + INSURANCE_USD) {
    return `fuel + insurance ${parts} (want ${FUEL_USD + INSURANCE_USD})`;
  }
  const gap = Math.round((euBase - usBase) * 100) / 100;
  return gap === BASE_GAP_USD
    ? null
    : `EU base minus US base ${gap} (want freight ${BASE_FREIGHT_USD} + fuel and insurance ${parts} = ${BASE_GAP_USD})`;
}

/** RA-809d: the legacy CIF anchor still charges US duty on the derived goods value. */
function legacyCifDuty(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const goods = itemOf(c, "Goods Value");
  if (typeof goods === "string") return goods;
  if (goods.amount !== GOODS_VALUE_USD) {
    return `Goods Value ${goods.amount} (want ${GOODS_VALUE_USD})`;
  }
  if (!goods.description.includes("assumed to include the fuel surcharge")) {
    return `Goods Value description ${JSON.stringify(goods.description)} does not state the fuel-surcharge assumption`;
  }
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  return duty.amount === US_DUTY_USD
    ? null
    : `legacy CIF path Import Duty ${duty.amount} (want ${US_DUTY_USD})`;
}

const probe = createProbe("[§8.A] EBATT-809 landed-cost valuation basis");

async function main(): Promise<void> {
  const goodsUs = await safePost(body("US", { goodsValueUsd: GOODS_VALUE_USD }), COOKIE);
  const goodsEu = await safePost(body("EU", { goodsValueUsd: GOODS_VALUE_USD }), COOKIE);

  await probe.leg("809a", async () => (typeof goodsUs === "string" ? goodsUs : fobDuty(goodsUs)));
  await probe.leg("809b", async () => (typeof goodsEu === "string" ? goodsEu : cifDuty(goodsEu)));
  await probe.leg("809c", async () => basisGap(goodsUs, goodsEu));

  const legacyUs = await safePost(body("US", { cifValueUsd: CIF_VALUE_USD }), COOKIE);
  await probe.leg("809d", async () => legacyCifDuty(legacyUs));

  await probe.leg("809e", async () => {
    const r = await post(body("US", { cifValueUsd: CIF_VALUE_USD }), null);
    return r.status === HTTP_UNAUTHORIZED
      ? null
      : `no-cookie status ${r.status} (want ${HTTP_UNAUTHORIZED})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("809-main", errorText(err));
  probe.finish();
});
