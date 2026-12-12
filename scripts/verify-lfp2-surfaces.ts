/**
 * EBATT-939 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. The LFP-2 surfaces the AI assistant and the calculator expose
 * since EBATT-938/939, against a real Workers preview and the real shipped
 * components — never a mock.
 *
 *   RA-939a  GET /tools/ieee-485-battery-sizing returns 200 text/html, and
 *            POST /api/v1/calculate/ieee485 with a 0 °C, 48 V, 15-cell lithium
 *            body returns a `lithiumSizing` block whose provisional stamps are
 *            both current disclosures. Rendering the shipped
 *            `LithiumSizingSummary` with that block prints "no cold derate
 *            applied.", "current rating not derated for temperature.",
 *            "continuous current rating not entered.", "1 C assumed.",
 *            "Current rating: 1 C (default)" and "LFP-2".
 *   RA-939b  the shipped `createCalculationTools` executes `calculateIEEE485`
 *            with minOperatingVoltage 44 and cableVoltageDrop 0.5; its
 *            `voltageNote` is the 43.50 V bus check and rendering the shipped
 *            `CalculationCard` prints it. The no-voltage control returns
 *            "Bus voltage under the last load: not checked.", prints it, and
 *            never prints "Current check at".
 *
 * A live POST /api/v1/ai/chat is not replayed: that route needs a real Anthropic
 * call (CI binds no ANTHROPIC_API_KEY) and has no fixture mode. This probe runs
 * the exact tool the chat mounts over the real engine and renders the exact card
 * the chat renders (the EBATT-929/931 pattern).
 *
 * SERVER-ONLY STUB. The tool and the engine import `server-only`, which throws
 * outside the react-server condition. `stubServerOnly()` below maps ONLY the
 * bare `server-only` specifier to an empty module in this probe process, copied
 * from scripts/verify-lfp-ai-card.ts:47-70 so this probe does not depend on
 * another item's helper. Every server-only module is imported dynamically inside
 * a leg, after the stub, so an import failure FAILs that leg.
 *
 * The probe never self-skips: a missing preview is a FAILED leg, never a skip.
 * Usage:
 *   BASE_URL=http://localhost:8788 npm run verify -- lfp2-surfaces
 * Exit 0 only when both legs PASS; a throw or zero legs exits 1.
 */
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as nodeModule from "node:module";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import type { AIEnv } from "../src/lib/ai/provider";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PAGE = "/tools/ieee-485-battery-sizing";
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;

// The shipped summary renders each engine stamp verbatim (it only appends
// a period), so these fragments are lowercase — match what it prints.
const STAMP_COLD = "no cold derate applied.";
const STAMP_NO_DERATE = "current rating not derated for temperature.";
const STAMP_NOT_ENTERED = "continuous current rating not entered.";
const STAMP_ONE_C = "1 C assumed.";
const BUS_CHECKED = "Current check at 43.50 V bus";
const BUS_DETAIL = "44.00 V minimum operating voltage less 0.50 V cable drop";
const BUS_NOT_CHECKED = "Bus voltage under the last load: not checked.";
const DEFAULT_CURRENT_LINE = "Current rating: 1 C (default)";

/** The empty ES module `server-only` resolves to inside this probe process. */
const EMPTY_MODULE_URL = "data:text/javascript,export {};";

type ResolveHook = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
type RegisterHooks = (hooks: { resolve: ResolveHook }) => unknown;

/** Maps the bare `server-only` specifier to an empty module for the rest of this process. */
function stubServerOnly(): void {
  const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;
  if (typeof registerHooks !== "function") {
    throw new Error(`node:module registerHooks is unavailable on Node ${process.version} (needs >= 22.15)`);
  }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: EMPTY_MODULE_URL, shortCircuit: true };
      return next(specifier, context);
    },
  });
}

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
  lithium: { cellsInSeries: number };
}

interface WireBlock {
  methodVersion?: string;
  governedBy?: string;
  provisional?: string | null;
  racks?: { racksRequired?: number; racksInstalled?: number };
}

interface Envelope {
  success?: boolean;
  result?: { lithiumSizing?: WireBlock };
  error?: { message?: string };
}

interface ToolOutput {
  error?: string;
  lithiumSizing?: { methodVersion?: string; voltageNote?: string | null } | null;
}

/** Full wire shape: the schema's #769 unit check skips `current: 0`, as the UI sends. */
const RA_BODY: CalcBody = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 2,
      current: 0,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "RA-939",
    },
  ],
  batteryType: "lithium",
  systemVoltage: 48,
  temperature: 0,
  lithium: { cellsInSeries: 15 },
};

/** The route's wire percentage: the engine block rendered by the shipped summary. */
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

function missing(text: string, wanted: readonly string[]): string[] {
  return wanted.filter((w) => !text.includes(w));
}

/** Renders the shipped summary with the wire block (the probe is `.ts`, so no JSX). */
async function renderSummary(block: unknown): Promise<string> {
  const { LithiumSizingSummary } = await import("../src/components/tools/LithiumSizingSummary");
  const Summary = LithiumSizingSummary as unknown as ComponentType<{ lithiumSizing: unknown }>;
  return renderedText(renderToStaticMarkup(createElement(Summary, { lithiumSizing: block })));
}

/** Runs the shipped tool over the real engine; `voltage` is omitted for the control. */
async function runTool(voltage: {
  minOperatingVoltage?: number;
  cableVoltageDrop?: number;
}): Promise<ToolOutput> {
  const { createCalculationTools } = await import("../src/lib/ai/tools/calculation-tools");
  const tools = createCalculationTools(
    { DB: {} } as unknown as AIEnv,
    { userId: undefined, tenantId: "ra-939", actor: null },
  );
  const execute = tools.calculateIEEE485.execute as unknown as (
    input: Record<string, unknown>,
    options: { toolCallId: string; messages: unknown[]; abortSignal: never },
  ) => Promise<ToolOutput>;
  return execute(
    {
      totalLoadWatts: 2000,
      autonomyMinutes: 480,
      systemVoltage: 48,
      batteryType: "lithium",
      loadType: "dc",
      temperature: 25,
      lithium: { cellsInSeries: 15 },
      ...voltage,
    },
    { toolCallId: "ra-939", messages: [], abortSignal: undefined as never },
  );
}

/** Renders the shipped `CalculationCard` the chat mounts (`.ts`, so no JSX). */
async function renderCard(data: unknown): Promise<string> {
  const { CalculationCard } = await import("../src/components/ai/cards/calculation-cards");
  const Card = CalculationCard as unknown as ComponentType<{ data: unknown }>;
  return renderedText(renderToStaticMarkup(createElement(Card, { data })));
}

const probe = createProbe("EBATT-939 §8.A LFP-2 surfaces");

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-939 LFP-2 surfaces against ${BASE_URL}`);
  stubServerOnly();

  await probe.leg("939a", async (): Promise<LegVerdict> => {
    const page = await probeFetch(
      `${BASE_URL}${PAGE}`,
      {},
      { retries: 0, label: "EBATT-939 GET calculator page" },
    );
    if (page.status !== 200) return `GET ${PAGE} status ${page.status}`;
    const contentType = page.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html")) {
      return `GET ${PAGE} content-type ${JSON.stringify(contentType)} (want text/html)`;
    }

    const res = await probeFetch(
      ROUTE,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(RA_BODY),
      },
      { retries: 0, label: "EBATT-939 POST calculate/ieee485" },
    );
    if (res.status !== 200) return `POST calculate/ieee485 status ${res.status}`;
    let envelope: Envelope;
    try {
      envelope = JSON.parse(res.text) as Envelope;
    } catch {
      return "POST body is not JSON";
    }
    if (envelope.success !== true) {
      return `success ${String(envelope.success)} (error ${JSON.stringify(envelope.error?.message ?? null)})`;
    }
    const block = envelope.result?.lithiumSizing;
    if (!block) return "result has no lithiumSizing block";

    const provisional = block.provisional ?? "";
    const lost = missing(provisional, [
      "current rating not derated for temperature",
      "continuous current rating not entered; 1 C assumed",
    ]);
    if (lost.length > 0) {
      return `provisional ${JSON.stringify(provisional)} is missing: ${lost.join(" | ")}`;
    }

    const text = await renderSummary(block);
    const absent = missing(text, [
      STAMP_COLD,
      STAMP_NO_DERATE,
      STAMP_NOT_ENTERED,
      STAMP_ONE_C,
      DEFAULT_CURRENT_LINE,
      "LFP-2",
    ]);
    if (absent.length > 0) {
      return `rendered summary is missing: ${absent.join(" | ")}; text ${JSON.stringify(text.slice(0, 300))}`;
    }
    return null;
  });

  await probe.leg("939b", async (): Promise<LegVerdict> => {
    const output = await runTool({ minOperatingVoltage: 44, cableVoltageDrop: 0.5 });
    if (output.error) return `tool error: ${output.error}`;
    const note = output.lithiumSizing?.voltageNote ?? "";
    if (!note.includes(BUS_CHECKED)) {
      return `voltageNote ${JSON.stringify(note)} is missing ${JSON.stringify(BUS_CHECKED)}`;
    }
    if (!note.includes(BUS_DETAIL)) {
      return `voltageNote ${JSON.stringify(note)} is missing ${JSON.stringify(BUS_DETAIL)}`;
    }
    if (note.includes("not checked")) {
      return `voltageNote ${JSON.stringify(note)} still says "not checked"`;
    }
    const text = await renderCard(output);
    const absent = missing(text, [BUS_CHECKED, BUS_DETAIL]);
    if (absent.length > 0) {
      return `rendered card is missing: ${absent.join(" | ")}`;
    }

    const control = await runTool({});
    if (control.error) return `control tool error: ${control.error}`;
    const controlNote = control.lithiumSizing?.voltageNote ?? "";
    if (controlNote !== BUS_NOT_CHECKED) {
      return `control voltageNote ${JSON.stringify(controlNote)} (want ${JSON.stringify(BUS_NOT_CHECKED)})`;
    }
    const controlText = await renderCard(control);
    if (!controlText.includes(BUS_NOT_CHECKED)) {
      return `control card is missing ${JSON.stringify(BUS_NOT_CHECKED)}`;
    }
    if (controlText.includes("Current check at")) {
      return "control card printed the bus check with no voltage supplied";
    }
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-939 probe crashed: ${errorText(err)}`);
  probe.finish();
});
