/**
 * EBATT-814 §8.A runtime acceptance, browser-free: a goods anchor with no freight returns a
 * partial landed cost whose freight-dependent lines are "not estimated", never $0.00.
 *
 *   RA-814a  POST /api/v1/logistics/calculate (FIXTURE session) VRLA, 100 units, CN→US,
 *            goodsValueUsd 2000, no baseFreightUsd → 200; estimateComplete false; total null;
 *            estimatedSubtotalUsd > 0; Goods Value 2000; Base Freight amount null with a
 *            "Freight not estimated" description; notEstimated includes Base Freight.
 *   RA-814b  The same body plus baseFreightUsd 3000 → 200; estimateComplete true; total > 0;
 *            estimatedSubtotalUsd === total; Base Freight 3000.
 *   RA-814c  CN destination, goodsValueUsd 2000, no freight → 200; Import Duty and VAT/GST
 *            amount null keeping the K2.4 "(indicative)" labels; Customs Clearance exactly
 *            "Flat fee per shipment (indicative)"; Terminal Handling unlabelled.
 *   RA-814d  US destination, cifValueUsd 50000, no freight → 200 and no landedCost (unchanged gate).
 *   RA-814e  RA-814a's body with no cookie → 401, so the 200s above are the authenticated answer.
 *
 * Needs the FIXTURE session from shared leg 0300 (scripts/seed-design-studio-e2e.ts); seeds
 * nothing, writes nothing. Five requests (four authenticated, one not).
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- freight-not-estimated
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
const GOODS_VALUE_USD = 2000;
const BASE_FREIGHT_USD = 3000;
const CIF_VALUE_USD = 50000;
const FREIGHT_UNKNOWN = "Freight not estimated";
const NOT_ESTIMATED = "not estimated";
const CN_DUTY = "10% (indicative) on CIF value (HS 8507.20, CN)";
const CN_VAT = "13% (indicative) on CIF + duty (CN)";
const CLEARANCE = "Flat fee per shipment (indicative)";
const INDICATIVE = " (indicative)";

interface LineItem {
  component: string;
  amount: number | null;
  description: string;
}
interface LandedCost {
  lineItems: LineItem[];
  totalLandedCostUsd: number | null;
  estimatedSubtotalUsd: number;
  estimateComplete: boolean;
  notEstimated: string[];
}
interface Calculated {
  landedCost?: LandedCost;
}

/** The calculate body: VRLA, 100 units, CN origin, plus the caller's cost parameters. */
function body(
  destinationCountry: string,
  extras: Record<string, unknown>,
): Record<string, unknown> {
  return {
    chemistry: "VRLA",
    batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
    batteryWeightKg: 25,
    quantity: 100,
    originCountry: "CN",
    destinationCountry,
    ...extras,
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
    { retries: 0, label: "EBATT-814 POST logistics/calculate" },
  );
  return { status: res.status, text: res.text };
}

/** A POST whose transport failure, status or shape becomes a leg detail instead of aborting. */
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

/** RA-814a: goods-only anchor, no freight — partial and never a zero freight line. */
function partialGoods(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const lc = c.landedCost;
  if (lc?.estimateComplete !== false) return `estimateComplete ${String(lc?.estimateComplete)} (want false)`;
  if (lc.totalLandedCostUsd !== null) return `totalLandedCostUsd ${String(lc.totalLandedCostUsd)} (want null)`;
  if (!(lc.estimatedSubtotalUsd > 0)) return `estimatedSubtotalUsd ${lc.estimatedSubtotalUsd} (want > 0)`;
  if (!lc.notEstimated.includes("Base Freight")) return `notEstimated ${JSON.stringify(lc.notEstimated)} lacks Base Freight`;
  const goods = itemOf(c, "Goods Value");
  if (typeof goods === "string") return goods;
  if (goods.amount !== GOODS_VALUE_USD) return `Goods Value amount ${String(goods.amount)} (want ${GOODS_VALUE_USD})`;
  const freight = itemOf(c, "Base Freight");
  if (typeof freight === "string") return freight;
  if (freight.amount !== null) return `Base Freight amount ${String(freight.amount)} (want null, never 0)`;
  return freight.description.includes(FREIGHT_UNKNOWN)
    ? null
    : `Base Freight description ${JSON.stringify(freight.description)} does not say "${FREIGHT_UNKNOWN}"`;
}

/** RA-814b: a supplied zero-or-more freight figure completes the estimate. */
function completeGoods(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const lc = c.landedCost;
  if (lc?.estimateComplete !== true) return `estimateComplete ${String(lc?.estimateComplete)} (want true)`;
  if (!(typeof lc.totalLandedCostUsd === "number" && lc.totalLandedCostUsd > 0)) {
    return `totalLandedCostUsd ${String(lc.totalLandedCostUsd)} (want > 0)`;
  }
  if (lc.estimatedSubtotalUsd !== lc.totalLandedCostUsd) {
    return `estimatedSubtotalUsd ${lc.estimatedSubtotalUsd} !== total ${lc.totalLandedCostUsd}`;
  }
  const freight = itemOf(c, "Base Freight");
  if (typeof freight === "string") return freight;
  return freight.amount === BASE_FREIGHT_USD
    ? null
    : `Base Freight amount ${String(freight.amount)} (want ${BASE_FREIGHT_USD})`;
}

/** RA-814c: a CN destination keeps the K2.4 labels on the partial duty/VAT/clearance lines. */
function cnLabels(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const duty = itemOf(c, "Import Duty");
  if (typeof duty === "string") return duty;
  if (duty.amount !== null) return `Import Duty amount ${String(duty.amount)} (want null)`;
  if (!duty.description.includes(CN_DUTY)) return `Import Duty description ${JSON.stringify(duty.description)} lacks "${CN_DUTY}"`;
  if (!duty.description.includes(NOT_ESTIMATED)) return `Import Duty description ${JSON.stringify(duty.description)} lacks "${NOT_ESTIMATED}"`;
  const vat = itemOf(c, "VAT/GST");
  if (typeof vat === "string") return vat;
  if (vat.amount !== null) return `VAT/GST amount ${String(vat.amount)} (want null)`;
  if (!vat.description.includes(CN_VAT)) return `VAT/GST description ${JSON.stringify(vat.description)} lacks "${CN_VAT}"`;
  const clearance = itemOf(c, "Customs Clearance");
  if (typeof clearance === "string") return clearance;
  if (clearance.description !== CLEARANCE) {
    return `Customs Clearance description ${JSON.stringify(clearance.description)} (want ${JSON.stringify(CLEARANCE)})`;
  }
  const terminal = itemOf(c, "Terminal Handling");
  if (typeof terminal === "string") return terminal;
  return terminal.description.includes(INDICATIVE)
    ? `Terminal Handling description ${JSON.stringify(terminal.description)} gained the label`
    : null;
}

const probe = createProbe("[§8.A] EBATT-814 freight not estimated");

async function main(): Promise<void> {
  const partialBody = body("US", { goodsValueUsd: GOODS_VALUE_USD });
  const completeBody = body("US", {
    goodsValueUsd: GOODS_VALUE_USD,
    baseFreightUsd: BASE_FREIGHT_USD,
  });

  await probe.leg("814a", async () => partialGoods(await safePost(partialBody, COOKIE)));
  await probe.leg("814b", async () => completeGoods(await safePost(completeBody, COOKIE)));
  await probe.leg("814c", async () =>
    cnLabels(await safePost(body("CN", { goodsValueUsd: GOODS_VALUE_USD }), COOKIE)),
  );

  await probe.leg("814d", async () => {
    const reply = await post(body("US", { cifValueUsd: CIF_VALUE_USD }), COOKIE);
    if (reply.status !== HTTP_OK) {
      return `calculate status ${reply.status}: ${reply.text.slice(0, BODY_SLICE)}`;
    }
    const env = JSON.parse(reply.text) as { result?: Record<string, unknown> };
    const result = env.result;
    if (!result) return "reply has no result";
    return "landedCost" in result ? "result.landedCost present (CIF gate changed)" : null;
  });

  await probe.leg("814e", async () => {
    const r = await post(partialBody, null);
    return r.status === HTTP_UNAUTHORIZED
      ? null
      : `no-cookie status ${r.status} (want ${HTTP_UNAUTHORIZED})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("814-main", errorText(err));
  probe.finish();
});
