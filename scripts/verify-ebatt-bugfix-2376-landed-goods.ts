/**
 * EBATT-BUGFIX-2376 §8.A runtime acceptance, browser-free: the landed-cost total includes the goods value.
 *
 *   RA-2376a  POST /api/v1/logistics/calculate (FIXTURE session) with CIF 100000 and freight 8000, CN→US VRLA → 200;
 *             result.landedCost.lineItems[0] is Goods Value 90450, and Goods Value + Base Freight + Fuel Surcharge +
 *             Marine Insurance equals the CIF value (CIF counted once).
 *   RA-2376b  Same reply: totalLandedCostUsd equals CIF + Import Duty + VAT/GST + Terminal Handling + Customs Clearance
 *             + Hazmat Surcharge (read from the returned items) and exceeds CIF; with one container it is 104265.75.
 *             Red on e64d6f3f3, which returned the charges alone (14050).
 *   RA-2376c  Same POST with no cookie → 401: the route is live and auth-gated, so the 200 above is its answer.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds nothing, writes nothing.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-2376-landed-goods
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";

const CIF_VALUE_USD = 100000;
const BASE_FREIGHT_USD = 8000;
/** CIF − 8000 freight − 1200 fuel surcharge (15%) − 350 marine insurance (0.35% of CIF). */
const EXPECTED_GOODS_USD = 90450;
/** CIF + 3165.75 duty (US 8507.20, 3.5% of goods 90450) + 0 VAT + 800 terminal handling + 150 customs + 150 hazmat, one container. */
const EXPECTED_TOTAL_ONE_CONTAINER_USD = 104265.75;

/** The route test's body (logistics-routes-calculate.test.ts) with the issue's CIF and freight. */
const BODY = {
  chemistry: "VRLA",
  batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
  batteryWeightKg: 25,
  quantity: 100,
  originCountry: "CN",
  destinationCountry: "US",
  baseFreightUsd: BASE_FREIGHT_USD,
  cifValueUsd: CIF_VALUE_USD,
};

const CIF_PARTS = ["Goods Value", "Base Freight", "Fuel Surcharge", "Marine Insurance"];
const CHARGES_ON_TOP_OF_CIF = ["Import Duty", "VAT/GST", "Terminal Handling", "Customs Clearance", "Hazmat Surcharge"];

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_URL = `${BASE_URL}/api/v1/logistics/calculate`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const BODY_SLICE = 200;

interface LineItem { component: string; amount: number }
interface LandedCost { lineItems: LineItem[]; totalLandedCostUsd: number }
interface Calculated { landedCost: LandedCost; containersRequired: number }

/** One POST to the calculate route; no retries. */
async function post(cookie: string | null): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await probeFetch(CALCULATE_URL, { method: "POST", headers, body: JSON.stringify(BODY) }, {
    retries: 0, label: "ebatt-bugfix-2376 POST logistics/calculate",
  });
  return { status: res.status, text: res.text };
}

/** The landed cost and container count from a 200 reply, or the reason there are none. */
function readReply(r: { status: number; text: string }): Calculated | string {
  if (r.status !== HTTP_OK) return `calculate status ${r.status}: ${r.text.slice(0, BODY_SLICE)}`;
  const env = JSON.parse(r.text) as {
    result?: { landedCost?: LandedCost; containerization?: { containersRequired?: number } };
  };
  const landed = env.result?.landedCost;
  if (!landed || !Array.isArray(landed.lineItems) || typeof landed.totalLandedCostUsd !== "number") {
    return "reply has no result.landedCost with lineItems and totalLandedCostUsd";
  }
  return { landedCost: landed, containersRequired: env.result?.containerization?.containersRequired ?? Number.NaN };
}

/** Sum of the named items to the cent, or the first missing name. */
function sumOf(items: LineItem[], names: string[]): number | string {
  let sum = 0;
  for (const name of names) {
    const item = items.find((li) => li.component === name);
    if (!item || typeof item.amount !== "number") return `no ${name} line item`;
    sum += item.amount;
  }
  return Math.round(sum * 100) / 100;
}

/** RA-2376a: Goods Value is first, 90450, and the CIF parts sum to CIF. */
function goodsFirst(c: Calculated): LegVerdict {
  const first = c.landedCost.lineItems[0];
  if (first?.component !== "Goods Value") return `lineItems[0] is ${String(first?.component)}, not Goods Value`;
  if (first.amount !== EXPECTED_GOODS_USD) return `Goods Value ${first.amount} (want ${EXPECTED_GOODS_USD})`;
  const parts = sumOf(c.landedCost.lineItems, CIF_PARTS);
  if (typeof parts === "string") return parts;
  return parts === CIF_VALUE_USD ? null : `goods + freight + fuel + insurance = ${parts} (want CIF ${CIF_VALUE_USD})`;
}

/** RA-2376b: total = CIF + import charges, above CIF, and 104265.75 for one container. */
function totalIncludesGoods(c: Calculated): LegVerdict {
  const total = c.landedCost.totalLandedCostUsd;
  const charges = sumOf(c.landedCost.lineItems, CHARGES_ON_TOP_OF_CIF);
  if (typeof charges === "string") return charges;
  const want = Math.round((CIF_VALUE_USD + charges) * 100) / 100;
  if (total !== want) return `totalLandedCostUsd ${total} (want CIF ${CIF_VALUE_USD} + charges ${charges} = ${want})`;
  if (total <= CIF_VALUE_USD) return `totalLandedCostUsd ${total} is not above CIF ${CIF_VALUE_USD}`;
  if (c.containersRequired !== 1) return `containersRequired ${c.containersRequired} (want 1 to pin ${EXPECTED_TOTAL_ONE_CONTAINER_USD})`;
  return total === EXPECTED_TOTAL_ONE_CONTAINER_USD ? null : `totalLandedCostUsd ${total} (want ${EXPECTED_TOTAL_ONE_CONTAINER_USD})`;
}

const probe = createProbe("[§8.A] EBATT-BUGFIX-2376 landed-cost total includes goods value");

async function main(): Promise<void> {
  let reply: Calculated | string = "calculate not run";
  try {
    reply = readReply(await post(COOKIE));
  } catch (err: unknown) {
    reply = `calculate request failed: ${errorText(err)}`;
  }
  const calculated = reply;

  await probe.leg("2376a", async () => (typeof calculated === "string" ? calculated : goodsFirst(calculated)));
  await probe.leg("2376b", async () => (typeof calculated === "string" ? calculated : totalIncludesGoods(calculated)));
  await probe.leg("2376c", async () => {
    const r = await post(null);
    return r.status === HTTP_UNAUTHORIZED ? null : `no-cookie status ${r.status} (want ${HTTP_UNAUTHORIZED})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("2376-main", errorText(err));
  probe.finish();
});
