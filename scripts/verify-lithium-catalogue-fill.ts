/**
 * EBATT-953 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. The catalogue pick's lithium fill end to end on a real Workers
 * preview and the real shipped components, never a mock:
 *
 *   RA-953a  POST /api/v1/calculate/ieee485 with the shipped buildLithiumQuery
 *            output for the fictional 230 Ah module (16 cells, 0.43 C, 1 C/10 s,
 *            -10/55 °C, 80 A charge limit, 0/45 °C window, 3.65 V/cell) over a
 *            5.12 kW / 60 min / 48 V load returns 200, governedBy "current",
 *            continuousC { 0.43, entered }, ratingC 0.43, ratedAhOneDecimal
 *            255.8 ± 0.05, rackAh 230 entered, 2 racks, minDischargeTemperature
 *            -10 and no provisional stamp.
 *   RA-953b  the control body (lithium { cellsInSeries: 16 }) governs by
 *            ampere-hours on the 1 C default and carries the default-current stamp.
 *   RA-953c  in-process: catalogueLithiumFill returns the ten SPEC §4.1 values,
 *            catalogueFillMarks holds all ten, and buildLithiumQuery on that form
 *            equals the exact lithium object RA-953a posted.
 *   RA-953d  the same module with bms_discharge_cutoff_a null fills no continuousC
 *            and no tier1 mark; its request keeps the default-current stamp.
 *   RA-953e  in-process render of the shipped plate and summary: ten catalogue rows;
 *            the summary says "Current rating: 0.43 C (catalogue)" and lists the
 *            form's fill; without the catalogue prop it says (entered).
 *   RA-953f  GET /tools/ieee-485-battery-sizing returns 200 text/html.
 *
 * The picker is client-side and this probe is browser-free; the click-to-hook link
 * is proved by the shipped jsdom hook test, and the live GET /api/v1/batteries/{id}
 * payload carrying lithium_module is EBATT-940's pinned legs. This probe never
 * self-skips: a missing preview is a FAILED leg.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- lithium-catalogue-fill
 * Exit 0 only when all six legs PASS; a throw or zero legs exits 1.
 */
import { isDeepStrictEqual } from "node:util";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  catalogueLithiumFill,
  catalogueFillMarks,
  LITHIUM_CATALOGUE_FIELD_ORDER,
  type CatalogueFillBattery,
} from "../src/lib/batteries/lithium-catalogue-fill";
import {
  buildLithiumQuery,
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingFieldValues,
} from "../src/hooks/lithium-sizing-query";
import type { LithiumModuleFill } from "../src/lib/batteries/lithium-module-schemas";
import type { LithiumSizingQuery } from "../src/lib/calculations/shared/lithium-sizing-types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;
const PAGE = "/tools/ieee-485-battery-sizing";
const DEFAULT_CURRENT_STAMP = "continuous current rating not entered; 1 C assumed";

interface CalcLoad {
  id: number;
  type: "dc";
  power: number;
  current: number;
  startTime: number;
  endTime: number;
  duration: number;
  powerFactor: number;
  inverterEfficiency: number;
  description: string;
}

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium";
  systemVoltage: number;
  temperature: number;
  designMargin: number;
  lithium: LithiumSizingQuery;
}

interface Factor {
  value: number | null;
  source?: string;
}

interface LithiumBlock {
  governedBy?: string;
  ratedAhOneDecimal?: number;
  provisional?: string | null;
  minDischargeTemperature?: number;
  factors?: {
    continuousC?: Factor;
    rackAh?: Factor;
    maxDischargeTemperature?: Factor;
  };
  current?: { governingRun?: { ratingC?: number } | null };
  racks?: { racksRequired?: number };
}

interface Envelope {
  success?: boolean;
  result?: { lithiumSizing?: LithiumBlock };
  error?: { message?: string };
}

interface Reply {
  status: number;
  body: Envelope | null;
  text: string;
}

/** The fictional module (OD-53 g: no real product name). */
function fiction(overrides: Partial<LithiumModuleFill> = {}): LithiumModuleFill {
  return {
    cells_in_series: 16,
    module_low_voltage_disconnect_v: null,
    charge_voltage_v: 58.4,
    bms_discharge_cutoff_a: 100,
    short_time_peak_w: null,
    short_time_peak_w_seconds: null,
    short_time_peak_a: 230,
    short_time_peak_a_seconds: 10,
    charge_current_limit_a: 80,
    charge_temp_min_c: 0,
    charge_temp_max_c: 45,
    discharge_temp_min_c: -10,
    discharge_temp_max_c: 55,
    cycle_life_cycles: null,
    cycle_life_rate_c: null,
    cycle_life_temp_c: null,
    cycle_life_depth_pct: null,
    cycle_life_end_soh_pct: null,
    calendar_life_years: null,
    ...overrides,
  };
}

function fictionBattery(overrides: Partial<LithiumModuleFill> = {}): CatalogueFillBattery {
  return { chemistry: "LiFePO4", nominal_capacity_ah: 230, lithium_module: fiction(overrides) };
}

/** The filled form, its marks and the exact request the hook would build. */
function filled(): { fields: LithiumSizingFieldValues; marks: ReturnType<typeof catalogueFillMarks>; lithium: LithiumSizingQuery } {
  const fill = catalogueLithiumFill(fictionBattery());
  if (fill === null) throw new Error("fictional module produced no fill");
  const fields: LithiumSizingFieldValues = { ...EMPTY_LITHIUM_FIELDS, ...fill };
  const built = buildLithiumQuery(fields);
  if (built.query === undefined) throw new Error(`buildLithiumQuery errors: ${JSON.stringify(built.errors)}`);
  return { fields, marks: catalogueFillMarks(fill, fields), lithium: built.query };
}

/** One 5.12 kW DC load over 0-60 min at 48 V: 100 A and 100 Ah removed. */
function body(lithium: LithiumSizingQuery): CalcBody {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 5.12,
        current: 100,
        startTime: 0,
        endTime: 60,
        duration: 60,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "RA-953",
      },
    ],
    batteryType: "lithium",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.1,
    lithium,
  };
}

async function post(payload: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) },
    { retries: 0, label: "EBATT-953 POST calculate/ieee485" },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, text: res.text };
}

/** The 200 envelope's result, or a FAIL reason naming only status/scalars. */
function resultOf(reply: Reply): { lithiumSizing?: LithiumBlock } | string {
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return "body is not JSON";
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  return reply.body.result ?? "body has no result";
}

function within(actual: number | undefined, want: number, tolerance: number): boolean {
  return typeof actual === "number" && Math.abs(actual - want) <= tolerance;
}

/** Strip comments/tags, decode the five entities, collapse whitespace (verify-lfp2-surfaces.ts). */
function renderedText(markup: string): string {
  return markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

type AnyComponent = ComponentType<Record<string, unknown>>;

function renderComponent(component: unknown, props: Record<string, unknown>): string {
  return renderedText(renderToStaticMarkup(createElement(component as AnyComponent, props)));
}

const probe = createProbe("EBATT-953 §8.A lithium catalogue fill");
let filledResult: LithiumBlock | null = null;
let postedLithium: LithiumSizingQuery | null = null;

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-953 lithium catalogue fill against ${BASE_URL}`);

  await probe.leg("953a", async (): Promise<LegVerdict> => {
    const form = filled();
    postedLithium = form.lithium;
    const result = resultOf(await post(body(form.lithium)));
    if (typeof result === "string") return result;
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    filledResult = block;

    const lost: string[] = [];
    if (block.governedBy !== "current") lost.push(`governedBy ${JSON.stringify(block.governedBy)}`);
    const cc = block.factors?.continuousC;
    if (!(cc?.value === 0.43 && cc.source === "entered")) lost.push(`continuousC ${JSON.stringify(cc)}`);
    if (block.current?.governingRun?.ratingC !== 0.43) lost.push(`ratingC ${JSON.stringify(block.current?.governingRun?.ratingC)}`);
    if (!within(block.ratedAhOneDecimal, 255.8, 0.05)) lost.push(`ratedAhOneDecimal ${JSON.stringify(block.ratedAhOneDecimal)}`);
    const rack = block.factors?.rackAh;
    if (!(rack?.value === 230 && rack.source === "entered")) lost.push(`rackAh ${JSON.stringify(rack)}`);
    if (block.racks?.racksRequired !== 2) lost.push(`racksRequired ${JSON.stringify(block.racks?.racksRequired)}`);
    if (block.minDischargeTemperature !== -10) lost.push(`minDischargeTemperature ${JSON.stringify(block.minDischargeTemperature)}`);
    if (block.provisional !== null) lost.push(`provisional ${JSON.stringify(block.provisional)}`);
    return lost.length > 0 ? lost.join("; ") : null;
  });

  await probe.leg("953b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(body({ cellsInSeries: 16 })));
    if (typeof result === "string") return result;
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    const lost: string[] = [];
    if (block.governedBy !== "ampere-hours") lost.push(`governedBy ${JSON.stringify(block.governedBy)}`);
    const cc = block.factors?.continuousC;
    if (!(cc?.value === 1 && cc.source === "default")) lost.push(`continuousC ${JSON.stringify(cc)}`);
    if (!(block.provisional ?? "").includes(DEFAULT_CURRENT_STAMP)) {
      lost.push(`provisional ${JSON.stringify(block.provisional)}`);
    }
    return lost.length > 0 ? lost.join("; ") : null;
  });

  await probe.leg("953c", async (): Promise<LegVerdict> => {
    const fill = catalogueLithiumFill(fictionBattery());
    if (fill === null) return "catalogueLithiumFill returned null";
    const want = {
      cellsInSeries: 16,
      rackAh: 230,
      continuousC: 0.43,
      tiers: [
        { cRating: 1, durationSeconds: 10 },
        { cRating: "", durationSeconds: "" },
        { cRating: "", durationSeconds: "" },
      ],
      minDischargeTemperature: -10,
      maxDischargeTemperature: 55,
      chargeCurrentLimitA: 80,
      chargeTemperatureMinC: 0,
      chargeTemperatureMaxC: 45,
      cellChargeMaxV: 3.65,
    };
    if (!isDeepStrictEqual(fill, want)) return `fill ${JSON.stringify(fill)}`;
    const form = filled();
    if (!isDeepStrictEqual([...form.marks], [...LITHIUM_CATALOGUE_FIELD_ORDER])) {
      return `marks ${JSON.stringify([...form.marks])}`;
    }
    if (postedLithium === null) return "RA-953a posted no lithium object";
    if (!isDeepStrictEqual(form.lithium, postedLithium)) return "query drifted from the RA-953a body";
    return null;
  });

  await probe.leg("953d", async (): Promise<LegVerdict> => {
    const fill = catalogueLithiumFill(fictionBattery({ bms_discharge_cutoff_a: null }));
    if (fill === null) return "no-cutoff module produced no fill";
    if ("continuousC" in fill) return `fill still carries continuousC ${JSON.stringify(fill.continuousC)}`;
    const fields: LithiumSizingFieldValues = { ...EMPTY_LITHIUM_FIELDS, ...fill };
    const marks = catalogueFillMarks(fill, fields);
    if (marks.has("continuousC") || marks.has("tier1")) return `marks ${JSON.stringify([...marks])}`;
    const built = buildLithiumQuery(fields);
    if (built.query === undefined) return `buildLithiumQuery errors: ${JSON.stringify(built.errors)}`;
    const result = resultOf(await post(body(built.query)));
    if (typeof result === "string") return result;
    const block = result.lithiumSizing;
    if (block?.factors?.continuousC?.source !== "default") {
      return `continuousC ${JSON.stringify(block?.factors?.continuousC)}`;
    }
    if (!(block.provisional ?? "").includes(DEFAULT_CURRENT_STAMP)) {
      return `provisional ${JSON.stringify(block.provisional)}`;
    }
    return null;
  });

  await probe.leg("953e", async (): Promise<LegVerdict> => {
    if (filledResult === null) return "RA-953a left no result to render";
    const form = filled();
    const plateModule = await import("../src/components/tools/LithiumCatalogueFill");
    const summaryModule = await import("../src/components/tools/LithiumSizingSummary");
    const plateText = renderComponent(plateModule.LithiumCatalogueFill, {
      fields: form.fields,
      marks: form.marks,
    });
    for (const label of plateModule.LITHIUM_CATALOGUE_FIELD_LABELS
      ? Object.values(plateModule.LITHIUM_CATALOGUE_FIELD_LABELS)
      : []) {
      if (!plateText.includes(label)) return `plate is missing ${JSON.stringify(label)}`;
    }
    if (!plateText.includes("continuous rating: 0.43 C — catalogue")) {
      return `plate text ${JSON.stringify(plateText.slice(0, 300))}`;
    }

    const summaryText = renderComponent(summaryModule.LithiumSizingSummary, {
      lithiumSizing: filledResult,
      catalogue: { marks: form.marks, fields: form.fields },
    });
    for (const wanted of [
      "Current rating: 0.43 C (catalogue)",
      "Sized by: the current limit",
      "Catalogue fill in the form:",
    ]) {
      if (!summaryText.includes(wanted)) return `summary is missing ${JSON.stringify(wanted)}`;
    }

    const plainText = renderComponent(summaryModule.LithiumSizingSummary, {
      lithiumSizing: filledResult,
    });
    if (!plainText.includes("Current rating: 0.43 C (entered)")) {
      return `plain summary ${JSON.stringify(plainText.slice(0, 300))}`;
    }
    if (plainText.includes("Catalogue fill in the form:")) return "plain summary printed the fill line";
    return null;
  });

  await probe.leg("953f", async (): Promise<LegVerdict> => {
    const page = await probeFetch(`${BASE_URL}${PAGE}`, {}, { retries: 0, label: "EBATT-953 GET calculator page" });
    if (page.status !== 200) return `GET ${PAGE} status ${page.status}`;
    const contentType = page.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) return `GET ${PAGE} content-type ${JSON.stringify(contentType)}`;
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-953 probe crashed: ${errorText(err)}`);
  probe.finish();
});
