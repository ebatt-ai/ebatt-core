/**
 * EBATT-938 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the public IEEE 485 route sizes
 * lithium through LFP-2 (ADR-077 amendment) and:
 *
 *   RA-938a  a lithium body at 56 °C with no maxDischargeTemperature → 400
 *            validation_error whose message names the maximum discharge
 *            temperature and the 55 °C default, and carries no result.
 *   RA-938b  the same body at 25 °C with no rating → 200, methodVersion
 *            "LFP-2" and the default-current provisional stamp.
 *   RA-938c  a 10 °C body with the 0/25 °C table → 200, the 0 °C row's 0.5 C
 *            rating, applied at 0 °C; the same table at -5 °C → 400 naming the
 *            coldest row 0 °C (the Sprint 4 schema refusal).
 *   RA-938d  cellChemistry "NMC" → 400 naming LFP only; "LFP" → 200 with an
 *            entered LFP factor.
 *   RA-938e  in-process: a deep-cloned stored result relabelled LFP-1 keeps its
 *            LFP-1 methodVersion through buildComplianceCertProps and the report section
 *            prints "Method LFP-1" and "Basis of the LFP-1 sizing".
 *
 * SERVER-ONLY STUB. The compiler and the report section import `server-only`,
 * which throws outside the react-server condition. The local `stubServerOnly()`
 * below maps ONLY the bare `server-only` specifier to an empty module — copied
 * from scripts/verify-lfp-ai-card.ts:47-70 so this probe does not depend on
 * another item's helper. Those modules are imported dynamically inside the leg,
 * after the stub, so an import failure FAILs that leg instead of crashing.
 *
 * The probe never self-skips. Usage:
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp2-engine.ts
 * Exit 0 only when all five legs PASS; a throw or zero legs exits 1.
 */
import * as nodeModule from "node:module";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;
const DEFAULT_CURRENT = "continuous current rating not entered; 1 C assumed";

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

interface RatingRow {
  temperatureC: number;
  continuousC: number;
}

interface LithiumOptions {
  cellsInSeries: number;
  maxDischargeTemperature?: number;
  cellChemistry?: string;
  currentRatingByTemperature?: RatingRow[];
}

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium";
  systemVoltage: number;
  temperature: number;
  lithium: LithiumOptions;
}

interface Factor<T> {
  value?: T;
  source?: string;
}

interface LithiumResult {
  methodVersion?: string;
  governedBy?: string;
  provisional?: string | null;
  factors?: {
    continuousC?: Factor<number>;
    currentRatingAppliedAtC?: Factor<number | null>;
    cellChemistry?: Factor<string>;
    maxDischargeTemperature?: Factor<number>;
  };
}

interface CalcResult {
  requiredCellCapacity?: number;
  lithiumSizing?: LithiumResult;
}

interface ValidationIssue {
  path?: string;
  message?: string;
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { type?: string; message?: string; details?: { issues?: ValidationIssue[] } };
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
    description: `RA-938 load ${id}`,
  };
}

const ROW1: CalcLoad[] = [dcLoad(1, 2, 0, 480), dcLoad(2, 0.12, 480, 481)];
const RATING_TABLE: RatingRow[] = [
  { temperatureC: 0, continuousC: 0.5 },
  { temperatureC: 25, continuousC: 1 },
];

function body(temperature: number, lithium: Partial<LithiumOptions> = {}): CalcBody {
  return {
    loads: ROW1,
    batteryType: "lithium",
    systemVoltage: 48,
    temperature,
    lithium: { cellsInSeries: 15, ...lithium },
  };
}

interface Reply {
  status: number;
  body: Envelope | null;
}

const probe = createProbe("EBATT-938 §8.A LFP-2 engine");

async function post(calcBody: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(calcBody),
    },
    { retries: 0, label: "EBATT-938 POST calculate/ieee485" },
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

/** Collapse a rendered PDF's whitespace so a wrapped line still matches. */
function collapse(value: string): string {
  return value.replace(/-\s*/g, "").replace(/\s+/g, " ").trim();
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-938 LFP-2 engine against ${BASE_URL}`);

  await probe.leg("938a", async (): Promise<LegVerdict> => {
    const reply = await post(body(56));
    if (reply.status !== 400) return `status ${reply.status} (want 400)`;
    if (reply.body === null) return "body is not JSON";
    if (reply.body.error?.type !== "validation_error") {
      return `error.type ${JSON.stringify(reply.body.error?.type)} (want validation_error)`;
    }
    const message = reply.body.error.message ?? "";
    if (!/maximum discharge temperature/.test(message)) {
      return `error.message ${JSON.stringify(message)} does not name the maximum discharge temperature`;
    }
    if (!/55/.test(message)) {
      return `error.message ${JSON.stringify(message)} does not name 55`;
    }
    if (reply.body.result !== undefined) return "the 400 envelope carried a result";
    return null;
  });

  await probe.leg("938b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(body(25)));
    if (typeof result === "string") return result;
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    if (block.methodVersion !== "LFP-2") {
      return `methodVersion ${JSON.stringify(block.methodVersion)} (want LFP-2)`;
    }
    if (block.provisional !== DEFAULT_CURRENT) {
      return `provisional ${JSON.stringify(block.provisional)} (want ${JSON.stringify(DEFAULT_CURRENT)})`;
    }
    return null;
  });

  await probe.leg("938c", async (): Promise<LegVerdict> => {
    const applied = resultOf(
      await post(body(10, { currentRatingByTemperature: RATING_TABLE })),
    );
    if (typeof applied === "string") return applied;
    const factors = applied.lithiumSizing?.factors;
    if (factors?.continuousC?.value !== 0.5) {
      return `factors.continuousC.value ${String(factors?.continuousC?.value)} (want 0.5)`;
    }
    if (factors.currentRatingAppliedAtC?.value !== 0) {
      return `factors.currentRatingAppliedAtC.value ${String(factors.currentRatingAppliedAtC?.value)} (want 0)`;
    }
    const refused = await post(body(-5, { currentRatingByTemperature: RATING_TABLE }));
    if (refused.status !== 400) return `-5 °C status ${refused.status} (want 400)`;
    // The route returns the generic top-level "Input validation failed" for every
    // ieee485InputSchema violation and puts the specific text in
    // error.details.issues[] (route.ts:118-126), so read the issue, not error.message.
    const issues = refused.body?.error?.details?.issues ?? [];
    const coldIssue = issues.find((issue) =>
      /coldest current-rating row 0 °C/.test(issue.message ?? ""),
    );
    if (coldIssue === undefined) {
      return `-5 °C issues ${JSON.stringify(issues)} do not name the coldest current-rating row 0 °C`;
    }
    if (coldIssue.path !== "temperature") {
      return `-5 °C coldest-row issue path ${JSON.stringify(coldIssue.path)} (want temperature)`;
    }
    return null;
  });

  await probe.leg("938d", async (): Promise<LegVerdict> => {
    const refused = await post(body(25, { cellChemistry: "NMC" }));
    if (refused.status !== 400) return `NMC status ${refused.status} (want 400)`;
    if (!/LFP only/.test(refused.body?.error?.message ?? "")) {
      return `NMC message ${JSON.stringify(refused.body?.error?.message)} does not name LFP only`;
    }
    const accepted = resultOf(await post(body(25, { cellChemistry: "LFP" })));
    if (typeof accepted === "string") return accepted;
    const chemistry = accepted.lithiumSizing?.factors?.cellChemistry;
    if (chemistry?.value !== "LFP" || chemistry.source !== "entered") {
      return `factors.cellChemistry ${JSON.stringify(chemistry)} (want {value:LFP,source:entered})`;
    }
    return null;
  });

  await probe.leg("938e", async (): Promise<LegVerdict> => {
    stubServerOnly();
    const result = resultOf(await post(body(25)));
    if (typeof result === "string") return result;
    const stored = JSON.parse(JSON.stringify(result)) as CalcResult;
    if (stored.lithiumSizing === undefined) return "stored result has no lithiumSizing block";
    stored.lithiumSizing.methodVersion = "LFP-1";

    const { buildComplianceCertProps } = await import("../src/lib/design-package/compiler");
    const built = buildComplianceCertProps(stored as unknown as Record<string, unknown>, null);
    const block = built.ieee485Result.lithiumSizing;
    if (block?.methodVersion !== "LFP-1") {
      return `buildComplianceCertProps relabelled the saved block to ${JSON.stringify(block?.methodVersion)}`;
    }

    const React = await import("react");
    const { Document, Page, renderToBuffer } = await import("@react-pdf/renderer");
    const { IEEE485LithiumReportSection } = await import(
      "../src/components/tools/IEEE485LithiumReportSection"
    );
    const element = React.createElement(
      Document,
      null,
      React.createElement(
        Page,
        { size: "A4" },
        React.createElement(IEEE485LithiumReportSection, { lithium: block }),
      ),
    );
    const buffer = await renderToBuffer(element);
    const { extractText } = await import("unpdf");
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
    const rendered = collapse(String(text));
    for (const expected of ["Method LFP-1", "Basis of the LFP-1 sizing"]) {
      if (!rendered.includes(collapse(expected))) {
        return `the rendered saved result is missing ${JSON.stringify(expected)}`;
      }
    }
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-938 probe crashed: ${errorText(err)}`);
  probe.finish();
});
