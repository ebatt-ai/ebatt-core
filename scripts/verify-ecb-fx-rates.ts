/**
 * EBATT-810 §8.A runtime acceptance, browser-free: a dated ECB FX table converts the six quote
 * currencies on the landed-cost path, and a USD caller is unchanged.
 *
 *   RA-810a  POST /api/v1/logistics/calculate (FIXTURE session) VRLA, 100 units, CN→US, freight
 *            8000, goodsValueAmount 100000 in NZD → 200; Goods Value 54479.8 described as
 *            "goods value converted from NZD 100000.00 … 2026-11-23"; result.fxConversion carries
 *            currency NZD, usdPerUnit 0.544798, usdAmount 54479.8, date 2026-11-23 and a source
 *            naming the European Central Bank.
 *   RA-810b  The same body in EUR → 200; Goods Value 109390 at usdPerUnit 1.0939, a second
 *            currency end-to-end.
 *   RA-810c  A legacy goodsValueUsd 90450 body → 200; Goods Value 90450 and NO fxConversion key:
 *            the addition is additive.
 *   RA-810d  goodsValueAmount without goodsValueCurrency → 400 validation_error carrying
 *            "goodsValueCurrency is required with goodsValueAmount"; goodsValueCurrency without
 *            goodsValueAmount → 400 carrying "goodsValueCurrency requires goodsValueAmount".
 *   RA-810e  RA-810a's body with no cookie → 401, so the 200s above are the authenticated answer.
 *
 * Needs the FIXTURE session from shared leg 0250 (scripts/seed-design-studio-e2e.ts); seeds
 * nothing, writes nothing. Five authenticated POSTs (a, b, c, d ×2) plus one unauthenticated.
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ecb-fx-rates
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-design-studio-e2e";

export {};

const BASE_FREIGHT_USD = 8000;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CALCULATE_URL = `${BASE_URL}/api/v1/logistics/calculate`;
/** SESSION_CONFIG.COOKIE_NAME (src/lib/auth/types.ts) is "ebatt_session". */
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const BODY_SLICE = 200;

interface LineItem {
  component: string;
  amount: number;
  description: string;
}
interface FxConversion {
  currency: string;
  amount: number;
  usdPerUnit: number;
  usdAmount: number;
  date: string;
  source: string;
}
interface Calculated {
  landedCost?: { lineItems?: LineItem[] };
  fxConversion?: FxConversion;
}

/** The calculate body: VRLA, 100 units, CN origin, with whichever valuation anchor is given. */
function body(anchor: Record<string, unknown>): Record<string, unknown> {
  return {
    chemistry: "VRLA",
    batteryDimensions: { lengthMm: 350, widthMm: 170, heightMm: 285 },
    batteryWeightKg: 25,
    quantity: 100,
    originCountry: "CN",
    destinationCountry: "US",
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
    { retries: 0, label: "EBATT-810 POST logistics/calculate" },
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

/** The Goods Value amount and its description must carry the conversion note and the date. */
function convertedGoods(c: Calculated | string, amount: number, currency: string): LegVerdict {
  if (typeof c === "string") return c;
  const goods = itemOf(c, "Goods Value");
  if (typeof goods === "string") return goods;
  if (goods.amount !== amount) return `Goods Value ${goods.amount} (want ${amount})`;
  if (!goods.description.includes(`goods value converted from ${currency} 100000.00`)) {
    return `Goods Value description ${JSON.stringify(goods.description)} does not carry the ${currency} conversion note`;
  }
  return goods.description.includes("2026-11-23")
    ? null
    : `Goods Value description ${JSON.stringify(goods.description)} does not name the rate date`;
}

/** RA-810a: the NZD conversion reaches the Goods Value line and result.fxConversion. */
function nzdConversion(c: Calculated | string): LegVerdict {
  const goods = convertedGoods(c, 54479.8, "NZD");
  if (goods) return goods;
  const fx = (c as Calculated).fxConversion;
  if (!fx) return "result has no fxConversion";
  if (fx.currency !== "NZD") return `fxConversion.currency ${fx.currency} (want NZD)`;
  if (fx.amount !== 100000) return `fxConversion.amount ${fx.amount} (want 100000)`;
  if (fx.usdPerUnit !== 0.544798) return `fxConversion.usdPerUnit ${fx.usdPerUnit} (want 0.544798)`;
  if (fx.usdAmount !== 54479.8) return `fxConversion.usdAmount ${fx.usdAmount} (want 54479.8)`;
  if (fx.date !== "2026-11-23") return `fxConversion.date ${fx.date} (want 2026-11-23)`;
  return fx.source.includes("European Central Bank")
    ? null
    : `fxConversion.source ${JSON.stringify(fx.source)} does not name the ECB`;
}

/** RA-810b: a second currency (EUR) converts end-to-end. */
function eurConversion(c: Calculated | string): LegVerdict {
  const goods = convertedGoods(c, 109390, "EUR");
  if (goods) return goods;
  const fx = (c as Calculated).fxConversion;
  if (!fx) return "result has no fxConversion";
  if (fx.usdPerUnit !== 1.0939) return `fxConversion.usdPerUnit ${fx.usdPerUnit} (want 1.0939)`;
  return fx.usdAmount === 109390
    ? null
    : `fxConversion.usdAmount ${fx.usdAmount} (want 109390)`;
}

/** RA-810c: a USD body is unchanged and has no fxConversion key. */
function usdUnchanged(c: Calculated | string): LegVerdict {
  if (typeof c === "string") return c;
  const goods = itemOf(c, "Goods Value");
  if (typeof goods === "string") return goods;
  if (goods.amount !== 90450) return `Goods Value ${goods.amount} (want 90450)`;
  return "fxConversion" in c
    ? "a USD body gained an fxConversion key"
    : null;
}

/** RA-810d: the two incomplete-anchor bodies are refused with their specific messages. */
async function refusals(): Promise<LegVerdict> {
  const amountOnly = await post(body({ goodsValueAmount: 100000 }), COOKIE);
  if (amountOnly.status !== HTTP_BAD_REQUEST) {
    return `goodsValueAmount-only status ${amountOnly.status} (want ${HTTP_BAD_REQUEST}): ${amountOnly.text.slice(0, BODY_SLICE)}`;
  }
  const amountJson = JSON.parse(amountOnly.text) as {
    error?: { type?: string; details?: { issues?: { message: string }[] } };
  };
  if (amountJson.error?.type !== "validation_error") {
    return `goodsValueAmount-only error.type ${String(amountJson.error?.type)} (want validation_error)`;
  }
  const amountMessages = amountJson.error.details?.issues?.map((i) => i.message) ?? [];
  if (!amountMessages.includes("goodsValueCurrency is required with goodsValueAmount")) {
    return `goodsValueAmount-only issues ${JSON.stringify(amountMessages)}`;
  }

  const currencyOnly = await post(body({ goodsValueCurrency: "NZD" }), COOKIE);
  if (currencyOnly.status !== HTTP_BAD_REQUEST) {
    return `goodsValueCurrency-only status ${currencyOnly.status} (want ${HTTP_BAD_REQUEST}): ${currencyOnly.text.slice(0, BODY_SLICE)}`;
  }
  const currencyJson = JSON.parse(currencyOnly.text) as {
    error?: { type?: string; details?: { issues?: { message: string }[] } };
  };
  if (currencyJson.error?.type !== "validation_error") {
    return `goodsValueCurrency-only error.type ${String(currencyJson.error?.type)} (want validation_error)`;
  }
  const currencyMessages = currencyJson.error.details?.issues?.map((i) => i.message) ?? [];
  return currencyMessages.includes("goodsValueCurrency requires goodsValueAmount")
    ? null
    : `goodsValueCurrency-only issues ${JSON.stringify(currencyMessages)}`;
}

const probe = createProbe("[§8.A] EBATT-810 dated ECB FX table");

async function main(): Promise<void> {
  const nzdBody = body({ goodsValueAmount: 100000, goodsValueCurrency: "NZD" });
  const nzd = await safePost(nzdBody, COOKIE);
  await probe.leg("810a", async () => nzdConversion(nzd));

  const eur = await safePost(body({ goodsValueAmount: 100000, goodsValueCurrency: "EUR" }), COOKIE);
  await probe.leg("810b", async () => eurConversion(eur));

  const legacy = await safePost(body({ goodsValueUsd: 90450 }), COOKIE);
  await probe.leg("810c", async () => usdUnchanged(legacy));

  await probe.leg("810d", async () => refusals());

  await probe.leg("810e", async () => {
    const r = await post(nzdBody, null);
    return r.status === HTTP_UNAUTHORIZED
      ? null
      : `no-cookie status ${r.status} (want ${HTTP_UNAUTHORIZED})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("810-main", errorText(err));
  probe.finish();
});
