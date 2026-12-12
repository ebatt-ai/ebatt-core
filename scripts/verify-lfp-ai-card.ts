/**
 * EBATT-929 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. The LFP-2 AI result card renders the three facts the
 * `calculateIEEE485` tool has returned since EBATT-914 — the governing check,
 * the rack count and the engine's provisional stamps — from a real 48 V row-1
 * sizing, and renders none of the provisional content when the engine returns
 * none.
 *
 *   RA-929a  POST /api/v1/calculate/ieee485 with the row-1 body at 5 °C returns
 *            200 with requiredCellCapacity 483, governedBy "ampere-hours",
 *            racks 5/6 and the joined provisional stamp. Non-200, a missing block
 *            or any different value is a FAIL naming the observed scalars.
 *   RA-929b  the real tool over the real engine (same inputs) returns the three
 *            facts, cross-checked against RA-929a; rendering the real
 *            `CalculationCard` shows "Sized by: the ampere-hour limit",
 *            "Racks: 5 required / 6 installed" and both provisional sentences.
 *   RA-929c  the same call at 25 °C shows the governing and rack lines and no
 *            provisional block or sentence — the block is conditional.
 *   RA-929d  a VRLA fixture renders the unchanged IEEE 485 card and none of the
 *            lithium lines.
 *
 * A live POST /api/v1/ai/chat is not replayed: that route needs a real Anthropic
 * call (CI binds no ANTHROPIC_API_KEY) and has no fixture mode; this probe
 * replays the exact tool result the chat card consumes and renders the exact
 * component the chat mounts, anchored to the deployed engine by RA-929a.
 *
 * SERVER-ONLY STUB. The tool and the engine import `server-only`, which throws
 * outside the react-server condition. The local `stubServerOnly()` below maps
 * ONLY the bare `server-only` specifier to an empty module in this probe process
 * — copied from scripts/lib/ebatt-552-legs.ts:53-70 so this probe does not depend
 * on another item's helper. Every server-only module is imported dynamically
 * inside a leg, after the stub, so an import failure FAILs that leg.
 *
 * The probe never self-skips. Usage:
 *   BASE_URL=http://localhost:8788 npm run verify -- lfp-ai-card
 * Exit 0 only when all four legs PASS; a throw or zero legs exits 1.
 */
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as nodeModule from "node:module";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import type { AIEnv } from "../src/lib/ai/provider";
import { IEEE485_ACCURACY_NOTICE } from "../src/lib/calculations/shared/constants-public";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;
const JOINED =
  "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
const COLD_SENTENCE = "No cold derate applied.";
const CURRENT_SENTENCE = "Current rating not derated for temperature.";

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
  governedBy?: string;
  provisional?: string | null;
  racks?: { racksRequired?: number; racksInstalled?: number };
}

interface WireResult {
  requiredCellCapacity?: number;
  lithiumSizing?: WireBlock;
}

interface Envelope {
  success?: boolean;
  result?: WireResult;
  error?: { message?: string };
}

interface ToolOutput {
  error?: string;
  requiredCapacityAh?: number;
  governingCheck?: string | null;
  racks?: { required?: number; installed?: number; cRateOnRequiredRacks?: number } | null;
  provisional?: string | null;
  lithiumSizing?: { methodVersion?: string } | null;
}

interface Facts {
  requiredCapacityAh?: number;
  governingCheck: string | null;
  racksRequired?: number;
  racksInstalled?: number;
  provisional: string | null;
}

/** Full wire shape: the schema's #769 unit check skips `current: 0`, as the UI sends. */
function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): CalcLoad {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-929 load ${id}`,
  };
}

const ROW1: CalcBody = {
  loads: [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)],
  batteryType: "lithium",
  systemVoltage: 48,
  temperature: 5,
  lithium: { cellsInSeries: 15 },
};

/** Module-scope bridge so RA-929b compares the in-process tool against the preview. */
let previewFacts: Facts | null = null;

function factsOf(output: ToolOutput): Facts {
  return {
    requiredCapacityAh: output.requiredCapacityAh,
    governingCheck: output.governingCheck ?? null,
    racksRequired: output.racks?.required,
    racksInstalled: output.racks?.installed,
    provisional: output.provisional ?? null,
  };
}

function compare(expected: Facts, actual: Facts, prefix: string): string[] {
  const problems: string[] = [];
  if (actual.requiredCapacityAh !== expected.requiredCapacityAh) {
    problems.push(`${prefix}requiredCapacityAh ${String(actual.requiredCapacityAh)} (want ${String(expected.requiredCapacityAh)})`);
  }
  if (actual.governingCheck !== expected.governingCheck) {
    problems.push(`${prefix}governingCheck ${JSON.stringify(actual.governingCheck)} (want ${JSON.stringify(expected.governingCheck)})`);
  }
  if (actual.racksRequired !== expected.racksRequired) {
    problems.push(`${prefix}racksRequired ${String(actual.racksRequired)} (want ${String(expected.racksRequired)})`);
  }
  if (actual.racksInstalled !== expected.racksInstalled) {
    problems.push(`${prefix}racksInstalled ${String(actual.racksInstalled)} (want ${String(expected.racksInstalled)})`);
  }
  if (actual.provisional !== expected.provisional) {
    problems.push(`${prefix}provisional ${JSON.stringify(actual.provisional)} (want ${JSON.stringify(expected.provisional)})`);
  }
  return problems;
}

const ROW1_FACTS: Facts = {
  requiredCapacityAh: 483,
  governingCheck: "ampere-hours",
  racksRequired: 5,
  racksInstalled: 6,
  provisional: JOINED,
};

/** Runs the real shipped tool over the real engine with the row-1 inputs. */
async function runTool(
  temperature: number,
  lithium: Record<string, unknown> = { cellsInSeries: 15 },
): Promise<ToolOutput> {
  const { createCalculationTools } = await import("../src/lib/ai/tools/calculation-tools");
  const tools = createCalculationTools(
    { DB: {} } as unknown as AIEnv,
    { userId: undefined, tenantId: "ra-929", actor: null },
  );
  const execute = tools.calculateIEEE485.execute as unknown as (
    input: Record<string, unknown>,
    options: { toolCallId: string; messages: unknown[]; abortSignal: never },
  ) => Promise<ToolOutput>;
  return execute(
    {
      totalLoadWatts: 2000,
      autonomyMinutes: 480,
      momentaryLoadWatts: 120,
      momentaryDurationSeconds: 60,
      systemVoltage: 48,
      batteryType: "lithium",
      loadType: "dc",
      temperature,
      lithium,
    },
    { toolCallId: `ra-929-${temperature}`, messages: [], abortSignal: undefined as never },
  );
}

/** Renders the real card to static markup (the probe is `.ts`, so no JSX). */
async function renderCard(data: unknown): Promise<string> {
  const { CalculationCard } = await import("../src/components/ai/cards/calculation-cards");
  const Card = CalculationCard as unknown as ComponentType<{ data: unknown }>;
  return renderToStaticMarkup(createElement(Card, { data }));
}

/**
 * Text view of the markup: React 19 inserts `<!-- -->` separators between
 * adjacent text nodes, so strip comments and tags, decode the entities React
 * emits, and collapse whitespace before asserting sentences.
 */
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

const probe = createProbe("EBATT-929 §8.A LFP AI card");

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-929 LFP AI card against ${BASE_URL}`);
  stubServerOnly();

  await probe.leg("929a", async (): Promise<LegVerdict> => {
    const res = await probeFetch(
      ROUTE,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ROW1),
      },
      { retries: 0, label: "EBATT-929 POST calculate/ieee485" },
    );
    if (res.status !== 200) return `status ${res.status}`;
    let envelope: Envelope;
    try {
      envelope = JSON.parse(res.text) as Envelope;
    } catch {
      return "body is not JSON";
    }
    if (envelope.success !== true) return `success ${String(envelope.success)}`;
    const result = envelope.result;
    if (!result) return "body has no result";
    const block = result.lithiumSizing;
    if (!block) return "result has no lithiumSizing block";

    const facts: Facts = {
      requiredCapacityAh: result.requiredCellCapacity,
      governingCheck: block.governedBy ?? null,
      racksRequired: block.racks?.racksRequired,
      racksInstalled: block.racks?.racksInstalled,
      provisional: block.provisional ?? null,
    };
    const problems = compare(ROW1_FACTS, facts, "");
    if (problems.length > 0) return problems.join("; ");
    previewFacts = facts;
    return null;
  });

  await probe.leg("929b", async (): Promise<LegVerdict> => {
    const output = await runTool(5);
    if (output.error) return `tool error: ${output.error}`;
    const facts = factsOf(output);
    const problems = compare(ROW1_FACTS, facts, "");
    if (previewFacts === null) {
      problems.push("RA-929a recorded no preview result to cross-check");
    } else {
      problems.push(...compare(previewFacts, facts, "preview vs tool "));
    }
    if (problems.length > 0) return problems.join("; ");

    const markup = await renderCard(output);
    const text = renderedText(markup);
    const absent = missing(text, [
      "Sized by: the ampere-hour limit",
      "Racks: 5 required / 6 installed",
      COLD_SENTENCE,
      CURRENT_SENTENCE,
    ]);
    if (absent.length > 0) return `rendered card is missing: ${absent.join(" | ")}`;
    if (!markup.includes('data-testid="lfp1-provisional"')) {
      return `rendered card has no lfp1-provisional test id; text ${JSON.stringify(text.slice(0, 300))}`;
    }
    return null;
  });

  await probe.leg("929c", async (): Promise<LegVerdict> => {
    const output = await runTool(25, { cellsInSeries: 15, continuousC: 1 });
    if (output.error) return `tool error: ${output.error}`;
    const facts = factsOf(output);
    const problems: string[] = [];
    if (facts.governingCheck !== "ampere-hours") {
      problems.push(`governingCheck ${JSON.stringify(facts.governingCheck)} (want ampere-hours)`);
    }
    if (facts.racksRequired !== 5 || facts.racksInstalled !== 6) {
      problems.push(`racks ${String(facts.racksRequired)}/${String(facts.racksInstalled)} (want 5/6)`);
    }
    if (facts.provisional !== null) {
      problems.push(`provisional ${JSON.stringify(facts.provisional)} (want null at 25 °C)`);
    }
    if (problems.length > 0) return problems.join("; ");

    const markup = await renderCard(output);
    const text = renderedText(markup);
    const absent = missing(text, [
      "Sized by: the ampere-hour limit",
      "Racks: 5 required / 6 installed",
    ]);
    if (absent.length > 0) return `rendered card is missing: ${absent.join(" | ")}`;
    const leaked = [COLD_SENTENCE, CURRENT_SENTENCE].filter((s) => text.includes(s));
    if (leaked.length > 0) return `rendered card shows provisional copy: ${leaked.join(" | ")}`;
    if (markup.includes('data-testid="lfp1-provisional"')) {
      return "rendered card carries lfp1-provisional at 25 °C";
    }
    return null;
  });

  await probe.leg("929d", async (): Promise<LegVerdict> => {
    const markup = await renderCard({ requiredCapacityAh: 480, warnings: [] });
    const text = renderedText(markup);
    const absent = missing(text, [
      "IEEE 485 · BATTERY SIZING",
      "IEEE 485 COMPLIANT",
      IEEE485_ACCURACY_NOTICE.heading,
      "Required capacity",
    ]);
    if (absent.length > 0) return `VRLA card is missing: ${absent.join(" | ")}`;
    const leaked = ["LFP-2", "Sized by:", "Racks:"].filter((s) => text.includes(s));
    if (leaked.length > 0) return `VRLA card shows lithium copy: ${leaked.join(" | ")}`;
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-929 probe crashed: ${errorText(err)}`);
  probe.finish();
});
