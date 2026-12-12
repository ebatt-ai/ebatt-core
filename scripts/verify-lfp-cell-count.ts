/**
 * EBATT-942 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the public IEEE 485 route:
 *
 *   RA-942a  a lithium body at 48 V, 15 cells, floated at 54 V with a
 *            3.30-3.45 V/cell window → 200 and `lithiumSizing.stringDesign`
 *            whose float check is `high` at 3.60 V/cell, options `16..16`,
 *            recommended 16, and a "does not fit every entered limit" warning.
 *   RA-942b  the same body without the float inputs → the float check is
 *            `not-checked` with the exact message, and options/recommended are
 *            null.
 *   RA-942c  in-process: the fetched full `BatteryReport` (real
 *            `renderToBuffer` + `unpdf` read-back) carries "Method LFP-2" and
 *            does NOT carry "6.2.2" — the paid PDF is not the calculator.
 *
 * SERVER-ONLY STUB. The report components import `server-only`, which throws
 * outside the react-server condition. The local `stubServerOnly()` below maps
 * ONLY the bare `server-only` specifier to an empty module — copied from
 * scripts/verify-lfp2-engine.ts:47-72 so this probe does not depend on another
 * item's helper. Those modules are imported dynamically inside the leg, after
 * the stub, so an import failure FAILs that leg instead of crashing.
 *
 * The probe never self-skips: a missing preview or a refused request is a
 * FAILED leg with the observed value. Usage:
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-cell-count.ts
 * Exit 0 only when all three legs PASS; a throw or zero legs exits 1.
 */
import * as nodeModule from "node:module";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;
const FLOAT_NOT_CHECKED =
  "Float voltage: not checked — enter the bus float voltage and both float-window limits per cell.";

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
    throw new Error(
      `node:module registerHooks is unavailable on Node ${process.version} (needs >= 22.15)`,
    );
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

interface FloatInputs {
  cellsInSeries: number;
  floatVoltage?: number;
  cellFloatMinV?: number;
  cellFloatMaxV?: number;
}

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium";
  systemVoltage: number;
  temperature: number;
  designMargin: number;
  lithium: FloatInputs;
}

interface StringCheck {
  id?: string;
  status?: string;
  actualVpc?: number | null;
  message?: string;
}

interface StringDesign {
  cellsInSeries?: number;
  options?: { minCells: number; maxCells: number } | null;
  recommendedCells?: number | null;
  checks?: StringCheck[];
  warnings?: string[];
}

interface CalcResult {
  requiredCellCapacity?: number;
  lithiumSizing?: {
    systemVoltage?: number;
    stringDesign?: StringDesign;
  };
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { type?: string; message?: string };
}

/** The SPEC §8.A body: one 0.4992 kW DC load over 0-480 min at 48 V. */
function body(float: Omit<FloatInputs, "cellsInSeries">): CalcBody {
  return {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.4992,
        current: 10.4,
        startTime: 0,
        endTime: 480,
        duration: 480,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: "RA-942",
      },
    ],
    batteryType: "lithium",
    systemVoltage: 48,
    temperature: 25,
    designMargin: 1.1,
    lithium: { cellsInSeries: 15, ...float },
  };
}

interface Reply {
  status: number;
  body: Envelope | null;
}

const probe = createProbe("EBATT-942 §8.A LFP cell-count check");

async function post(calcBody: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(calcBody),
    },
    { retries: 0, label: "EBATT-942 POST calculate/ieee485" },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

/** A 200 envelope's result, or a FAIL reason naming only status/scalars. */
function resultOf(reply: Reply): CalcResult | string {
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return "body is not JSON";
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  return reply.body.result ?? "body has no result";
}

function floatCheck(design: StringDesign): StringCheck | undefined {
  return design.checks?.find((check) => check.id === "float");
}

/** Collapse a rendered PDF's whitespace so a wrapped line still matches. */
function collapse(value: string): string {
  return value.replace(/-\s*/g, "").replace(/\s+/g, " ").trim();
}

/** The RA-942a result captured for RA-942c; null until that leg runs. */
let raResult: CalcResult | null = null;

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-942 LFP cell-count check against ${BASE_URL}`);

  await probe.leg("942a", async (): Promise<LegVerdict> => {
    const reply = await post(body({ floatVoltage: 54, cellFloatMinV: 3.3, cellFloatMaxV: 3.45 }));
    const result = resultOf(reply);
    if (typeof result === "string") return result;
    raResult = result;
    const design = result.lithiumSizing?.stringDesign;
    if (design === undefined) return "result.lithiumSizing.stringDesign is missing";
    const float = floatCheck(design);
    if (float === undefined) return "stringDesign has no float check";
    if (float.status !== "high") {
      return `float status ${JSON.stringify(float.status)} (want high)`;
    }
    if (float.actualVpc !== 3.6) {
      return `float actualVpc ${String(float.actualVpc)} (want 3.6)`;
    }
    const options = design.options;
    if (
      options == null ||
      options.minCells !== 16 ||
      options.maxCells !== 16
    ) {
      return `options ${JSON.stringify(options)} (want {minCells:16,maxCells:16})`;
    }
    if (design.recommendedCells !== 16) {
      return `recommendedCells ${String(design.recommendedCells)} (want 16)`;
    }
    if (!(design.warnings ?? []).some((warning) => warning.includes("does not fit every entered limit"))) {
      return `warnings ${JSON.stringify(design.warnings)} do not contain "does not fit every entered limit"`;
    }
    return null;
  });

  await probe.leg("942b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(body({})));
    if (typeof result === "string") return result;
    const design = result.lithiumSizing?.stringDesign;
    if (design === undefined) return "result.lithiumSizing.stringDesign is missing";
    const float = floatCheck(design);
    if (float === undefined) return "stringDesign has no float check";
    if (float.status !== "not-checked") {
      return `float status ${JSON.stringify(float.status)} (want not-checked)`;
    }
    if (float.actualVpc !== null) {
      return `float actualVpc ${String(float.actualVpc)} (want null)`;
    }
    if (float.message !== FLOAT_NOT_CHECKED) {
      return `float message ${JSON.stringify(float.message)} (want ${JSON.stringify(FLOAT_NOT_CHECKED)})`;
    }
    if (design.options !== null) {
      return `options ${JSON.stringify(design.options)} (want null)`;
    }
    if (design.recommendedCells !== null) {
      return `recommendedCells ${String(design.recommendedCells)} (want null)`;
    }
    return null;
  });

  await probe.leg("942c", async (): Promise<LegVerdict> => {
    const result =
      raResult ??
      resultOf(await post(body({ floatVoltage: 54, cellFloatMinV: 3.3, cellFloatMaxV: 3.45 })));
    if (typeof result === "string") return result;
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    stubServerOnly();
    const { makeIEEE485Props } = await import("../src/__tests__/reports/ieee485-pdf-report-fixture");
    const { BatteryReport } = await import("../src/components/tools/IEEE485PDFReport");
    const base = makeIEEE485Props({ loadCount: 1, periodCount: 1 });
    const props = {
      ...base,
      savedAt: "2026-01-01",
      batterySpecs: {
        ...base.batterySpecs,
        type: "lithium",
        typeName: "Lithium-Ion",
        capacity: result.requiredCellCapacity ?? base.batterySpecs.capacity,
        voltage: block.systemVoltage ?? base.batterySpecs.voltage,
      },
      ieee485Result: result as unknown as (typeof base)["ieee485Result"],
    };

    const React = await import("react");
    const { renderToBuffer } = await import("@react-pdf/renderer");
    // The component's props are the report's, not @react-pdf's DocumentProps; cast
    // the element exactly as the report tests do (ieee485-lfp-page-labels.test.tsx).
    const element = React.createElement(BatteryReport, props) as unknown as Parameters<
      typeof renderToBuffer
    >[0];
    const buffer = await renderToBuffer(element);
    const { extractText } = await import("unpdf");
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
    const rendered = collapse(String(text));
    if (!rendered.includes(collapse("Method LFP-2"))) {
      return "the rendered paid PDF is missing \"Method LFP-2\"";
    }
    if (rendered.includes("6.2.2")) {
      return "the rendered paid PDF still contains 6.2.2";
    }
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-942 probe crashed: ${errorText(err)}`);
  probe.finish();
});
