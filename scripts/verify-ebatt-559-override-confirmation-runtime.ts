/**
 * EBATT-559 §8.A Runtime Acceptance — in a project chat, a differing model value on a held
 * sizing-basis key returns `needsConfirmation` and computes only with `confirmOverride` (#1239
 * part 3), proven with the REAL ai@6.0.69 `streamText`, the REAL tool factories and the REAL
 * IEEE 485 engine over REAL local D1 (the SQLite the preview serves). Mirrors
 * scripts/verify-ebatt-553-held-input-override-runtime.ts.
 *
 * WHY THIS PROBE EXISTS. The unit suite (src/__tests__/ai/held-input-confirm-gate.test.ts) mocks
 * `ai` and the IEEE 485 engine. Here the provider schema is what the real `streamText` hands a
 * `MockLanguageModelV3` in `options.tools`, the record comes from a seeded `project_contexts` row,
 * and the output is read back from `onFinish`'s `event.steps`. RA-559c can only compute if
 * `confirmOverride` survived the SDK's input validation and reached the gate (spec §4.2).
 *
 * LEGS. RA-559a (the 4 gated tools advertise `confirmOverride`; ventilation / H2 and the unwrapped
 * calculateIEEE485 do not), RA-559b (25 °C over 15 °C, no confirm → needsConfirmation, engine not
 * run), RA-559c (confirmed → computes with the note; saved basis still 15 °C), RA-559d (equal →
 * computes, no note), RA-559e (ungated ventilation temperature → computes with its note), RA-559f
 * (POST /api/v1/ai/chat bundle smoke; CI binds no ANTHROPIC_API_KEY, so a 503 is expected) and
 * RA-559g (GET /ai-assistant → 200, reusing RA-553e). RA-559f goes through `probeFetch` (#557);
 * the opt-in RA-559B1 (CONFIRM_BROWSER=1; Chromium; Tester-run) lives in scripts/lib/ebatt-559-confirm-browser-leg.ts.
 *
 * `stubServerOnly()` (scripts/lib/ebatt-552-legs.ts) maps `server-only` to an empty module in this
 * process before the tool modules are imported dynamically. Legs print `PASS  RA-559<x>` /
 * `FAIL  RA-559<x>` with exactly TWO spaces (`scripts/ra-floor-guard.sh` counts `PASS  RA-`); no
 * `.github/ra-floor.json` edit. NEVER SELF-SKIPS: a failed seed prints every leg as FAIL and exits 1.
 * Seeds its own 108 VDC / VRLA / 480 min / 15 °C project (fixed id, delete-then-insert), owned by the
 * runtime-acceptance fixture user. Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npm run preview   # RA-559f/g/B1 need it on BASE_URL (default http://localhost:8788)
 *        npm run verify -- ebatt-559-override-confirmation-runtime
 *        CONFIRM_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-559-override-confirmation-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { streamText, stepCountIs, type ToolSet } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { localDb, runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { stubServerOnly } from "./lib/ebatt-552-legs";
import { probeFetch } from "./lib/probe-fetch";
import { ra553e } from "./lib/ebatt-553-basis-browser-leg";
import { ra559B1, seedProjectSql } from "./lib/ebatt-559-confirm-browser-leg";
import type { AIEnv } from "../src/lib/ai/provider";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const CONFIRM_BROWSER = process.env.CONFIRM_BROWSER === "1";
const DEFAULT_LEGS = ["RA-559a", "RA-559b", "RA-559c", "RA-559d", "RA-559e", "RA-559f", "RA-559g"] as const;
type Leg = (typeof DEFAULT_LEGS)[number] | "RA-559B1";
const LEGS: readonly Leg[] = CONFIRM_BROWSER ? [...DEFAULT_LEGS, "RA-559B1"] : DEFAULT_LEGS;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PROJECT_ID = "559e0000-0000-4000-8000-000000000001";
const MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };
const GATED_INPUT = { ...MODEL_INPUT, temperature: 25 };
const CONFIRMED_INPUT = { ...GATED_INPUT, confirmOverride: ["temperature"] };
const EQUAL_INPUT = { ...MODEL_INPUT, temperature: 15 };
const VENT_INPUT = { hydrogenProductionRate: 0.0118, ventilationFlow: 2.95, roomHeight: 3, temperatureCelsius: 40, altitudeMeters: 0 };
const EXPECTED_MESSAGE =
  "Not calculated: sizing temperature 25 °C differs from the project's 15 °C. Ask the user whether to " +
  "\"Use sizing temperature 25 °C for this calculation\" or \"Keep the project's sizing temperature 15 °C\". " +
  "Call again with confirmOverride [\"temperature\"] only after the user explicitly agrees in this conversation; " +
  "to keep the project's values, call again without temperature. Never set confirmOverride on your own.";
const EXPECTED_NOTE = "Used sizing temperature 25 °C instead of the project's 15 °C.";
const VENT_NOTE = "Used design temperature 40 °C instead of the project's 30 °C.";
const TOOL = "calculateIEEE485";
const VENT_TOOL = "designVentilationSystem";
const UNGATED = ["designVentilationSystem", "runVentilationDesign", "calculateH2Zones"] as const;

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P : never;
type CallOptions = Parameters<MockLanguageModelV3["doStream"]>[0];
interface ProviderTool { type: string; name: string; inputSchema?: { properties?: Record<string, Record<string, unknown>>; required?: string[] } }
/** `steps` is the real `onFinish` event.steps; RA-559B1 persists them through `collectTurnParts`. */
interface Turn { providerTools: ProviderTool[]; output: Record<string, unknown> | null; detail: string; steps: unknown[] }

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const PROSE_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "p" },
  { type: "text-delta", id: "p", delta: "Done." },
  { type: "text-end", id: "p" },
  { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
];
const toolStep = (toolName: string, input: Record<string, unknown>): StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "tool-call", toolCallId: "call-559", toolName, input: JSON.stringify(input) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
];

/**
 * One real streamText turn over a scripted model. Function-form doStream ON PURPOSE (RA-536a):
 * it records the provider-level `options.tools` of the first step and serves the steps in order.
 */
async function runTurn(tools: ToolSet, toolName: string, input: Record<string, unknown> | null): Promise<Turn> {
  const steps = input ? [toolStep(toolName, input), PROSE_STEP] : [PROSE_STEP];
  let call = 0;
  let providerTools: ProviderTool[] = [];
  const model = new MockLanguageModelV3({
    doStream: async (options: CallOptions) => {
      if (call === 0) providerTools = (options.tools ?? []) as unknown as ProviderTool[];
      return { stream: convertArrayToReadableStream(steps[call++]) };
    },
  });
  let resolve!: (steps: unknown[]) => void;
  const finished = new Promise<unknown[]>((r) => (resolve = r));
  const result = streamText({
    model, prompt: "Size the battery for this project.", stopWhen: stepCountIs(5), tools,
    onFinish: (e) => resolve(e.steps as unknown[]),
  });
  await result.consumeStream();
  const finishedSteps = await finished;
  const parts = finishedSteps.flatMap((s) => (s as { content: Array<Record<string, unknown>> }).content);
  const res = parts.find((p) => p.type === "tool-result" || p.type === "tool-error");
  const output = res?.type === "tool-result" ? (res.output as Record<string, unknown>) : null;
  return { providerTools, output, detail: JSON.stringify(res ?? null).slice(0, 400), steps: finishedSteps };
}

interface Harness {
  plain: ToolSet;
  wrapped: ToolSet;
  rules: Readonly<Record<string, { confirm?: readonly string[] }>>;
  confirmNote: string;
}

/** The real factories (all 4 gated tools present), wrapped exactly as route.ts wraps them for an owned projectId. */
async function harness(): Promise<Harness> {
  stubServerOnly();
  const [{ createCalculationTools }, { createBatteryTools }, { createDesignTools }, { createRecommendationTools }, held, facing] =
    await Promise.all([
      import("../src/lib/ai/tools/calculation-tools"),
      import("../src/lib/ai/tools/battery-tools"),
      import("../src/lib/ai/tools/design-tools"),
      import("../src/lib/ai/tools/recommendation-tools"),
      import("../src/lib/ai/tools/project-held-inputs"),
      import("../src/lib/ai/tools/held-input-model-facing"),
    ]);
  const env = { DB: {} } as unknown as AIEnv;
  const plain = {
    ...createCalculationTools(env, { userId: undefined, tenantId: FIXTURE.tenantId, actor: null }),
    ...createBatteryTools(env, { userId: FIXTURE.userId, tenantId: FIXTURE.tenantId, actor: null }),
    ...createDesignTools(env, { userId: FIXTURE.userId, tenantId: FIXTURE.tenantId, actor: null }, PROJECT_ID),
    ...createRecommendationTools(env, { userId: FIXTURE.userId, tenantId: FIXTURE.tenantId, actor: null }),
  } as unknown as ToolSet;
  const wrapped = held.withProjectHeldInputs(plain, () => held.loadProjectRecord(localDb(), PROJECT_ID, FIXTURE.userId));
  return { plain, wrapped, rules: held.HELD_INPUT_RULES, confirmNote: facing.CONFIRM_OVERRIDE_NOTE };
}

const sorted = (xs: readonly unknown[]): string[] => xs.map(String).sort();

/** RA-559a: `confirmOverride` on exactly the 4 gated tools, as the provider receives it; then non-vacuity. */
async function ra559a(h: Harness, wrappedTurn: Turn): Promise<string | null> {
  const ruled = Object.entries(h.rules).filter(([, r]) => (r.confirm?.length ?? 0) > 0);
  if (ruled.length !== 4) return `expected 4 rules with confirm, found ${ruled.length}`;
  for (const [name, rule] of ruled) {
    const tool = wrappedTurn.providerTools.find((t) => t.name === name);
    const prop = tool?.inputSchema?.properties?.confirmOverride;
    if (!prop) return `${name}.confirmOverride missing from the provider schema`;
    if (prop.type !== "array") return `${name}.confirmOverride type ${JSON.stringify(prop.type)}`;
    const items = (prop.items as { enum?: unknown[] } | undefined)?.enum ?? [];
    if (!isDeepStrictEqual(sorted(items), sorted(rule.confirm ?? []))) return `${name}.confirmOverride enum ${JSON.stringify(items)}`;
    if ((tool?.inputSchema?.required ?? []).includes("confirmOverride")) return `${name}.confirmOverride is required`;
    if (prop.description !== h.confirmNote) return `${name}.confirmOverride description ${JSON.stringify(prop.description)}`;
  }
  for (const name of UNGATED) {
    const tool = wrappedTurn.providerTools.find((t) => t.name === name);
    if (!tool?.inputSchema?.properties) return `wrapped turn handed the provider no schema for ${name}`;
    if ("confirmOverride" in tool.inputSchema.properties) return `${name} advertises confirmOverride`;
  }
  const plain = (await runTurn(h.plain, TOOL, null)).providerTools.find((t) => t.name === TOOL)?.inputSchema?.properties;
  if (!plain) return `non-vacuity: unwrapped turn handed the provider no schema for ${TOOL}`;
  if ("confirmOverride" in plain) return `non-vacuity: unwrapped ${TOOL} advertises confirmOverride`;
  return null;
}

/** RA-559b: no confirm → needsConfirmation; the engine did not run. */
function ra559b(turn: Turn): string | null {
  const out = turn.output;
  if (!out) return `no tool-result (${turn.detail})`;
  if (out.needsConfirmation !== true) return `needsConfirmation ${JSON.stringify(out.needsConfirmation)} (${turn.detail})`;
  if (!isDeepStrictEqual(out.overrides, [{ key: "temperature", project: 15, proposed: 25 }])) {
    return `overrides ${JSON.stringify(out.overrides)}`;
  }
  if (out.message !== EXPECTED_MESSAGE) return `message ${JSON.stringify(out.message)}`;
  const leaked = ["requiredCapacityAh", "projectBasis", "projectBasisNote"].filter((k) => k in out);
  return leaked.length ? `the engine output leaked: ${leaked.join(", ")}` : null;
}

/** RA-559c: confirmed → the real engine ran with the note; the saved basis is unchanged. */
function ra559c(turn: Turn): string | null {
  const out = turn.output;
  if (!out) return `no tool-result (${turn.detail})`;
  if ("needsConfirmation" in out) return `still asked: ${turn.detail}`;
  if (!Number.isFinite(out.requiredCapacityAh)) return `requiredCapacityAh ${String(out.requiredCapacityAh)} (${turn.detail})`;
  if (out.projectBasisNote !== EXPECTED_NOTE) return `projectBasisNote ${JSON.stringify(out.projectBasisNote)}`;
  const rows = runSql(`SELECT sizing_inputs_json FROM project_contexts WHERE id = ${sqlText(PROJECT_ID)};`);
  const saved = JSON.parse(String(rows[0]?.sizing_inputs_json ?? "null")) as { sizingTemperatureC?: unknown } | null;
  if (saved?.sizingTemperatureC !== 15) return `saved sizingTemperatureC ${JSON.stringify(saved?.sizingTemperatureC)}, expected 15`;
  return null;
}

/** RA-559d: equal value → computes without asking and without a note. */
function ra559d(turn: Turn): string | null {
  const out = turn.output;
  if (!out) return `no tool-result (${turn.detail})`;
  if ("needsConfirmation" in out) return `asked about an equal value: ${turn.detail}`;
  if (!Number.isFinite(out.requiredCapacityAh)) return `requiredCapacityAh ${String(out.requiredCapacityAh)} (${turn.detail})`;
  if ("projectBasisNote" in out) return `unexpected projectBasisNote ${JSON.stringify(out.projectBasisNote)}`;
  const overridden = (out.projectBasis as { overridden?: unknown } | undefined)?.overridden;
  return isDeepStrictEqual(overridden, []) ? null : `projectBasis.overridden ${JSON.stringify(overridden)}`;
}

/** RA-559e: the ungated ventilation temperature keeps today's behaviour (computes, noted). */
function ra559e(turn: Turn): string | null {
  const out = turn.output;
  if (!out) return `no tool-result (${turn.detail})`;
  if ("needsConfirmation" in out) return `asked about an ungated key: ${turn.detail}`;
  if ("error" in out) return `error ${JSON.stringify(out.error)}`;
  return out.projectBasisNote === VENT_NOTE ? null : `projectBasisNote ${JSON.stringify(out.projectBasisNote)}`;
}

/** RA-559f (RA-553d precedent): PASS detail, or throws with the reason POST /api/v1/ai/chat did not answer. */
async function ra559f(): Promise<string> {
  const res = await probeFetch(`${BASE_URL}/api/v1/ai/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: `ebatt_session=${FIXTURE.sessionId}` },
    body: JSON.stringify({ messages: [{ role: "user", content: "EBATT-559 RA-559f bundle probe" }], projectId: PROJECT_ID }),
  }, { retries: 0, label: "EBATT-559 RA-559f POST /api/v1/ai/chat" });
  if (res.status === 503 && res.text.includes("AI service not configured")) {
    return "status 503: no ANTHROPIC_API_KEY bound — bundle loaded, route answered";
  }
  if (res.status < 500) return `status ${res.status}: bundle loaded, route answered`;
  throw new Error(`status ${res.status}: ${res.text.slice(0, 300)}`);
}

function failAll(reason: string): never {
  for (const leg of LEGS) console.log(`FAIL  ${leg} — ${reason}`);
  process.exit(1);
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message.split("\n")[0] : String(err));

/** Runs one leg; a throw or a mismatch prints FAIL. True when the leg passed. */
async function runLeg(leg: Leg, pass: () => string, run: () => Promise<string | null>): Promise<boolean> {
  let problem: string | null;
  try {
    problem = await run();
  } catch (err) {
    problem = `threw: ${reasonOf(err)}`;
  }
  console.log(problem === null ? `PASS  ${leg}  ${pass()}` : `FAIL  ${leg} — ${problem}`);
  return problem === null;
}

async function main(): Promise<void> {
  try {
    const seeded = runSql(seedProjectSql(PROJECT_ID));
    if (Number(seeded[0]?.n) !== 1) failAll(`seed did not leave exactly one fixture row (${JSON.stringify(seeded)})`);
  } catch (err) {
    failAll(`seed failed: ${reasonOf(err)}`);
  }
  let h: Harness | null = null;
  let gated: Turn | null = null;
  const setup = async (): Promise<Harness> => {
    h ??= await harness();
    gated ??= await runTurn(h.wrapped, TOOL, GATED_INPUT);
    return h;
  };
  const turnOf = async (tool: string, input: Record<string, unknown>): Promise<Turn> => runTurn((await setup()).wrapped, tool, input);
  let confirmed: Turn | null = null;
  let chatDetail = "";
  const results = [
    await runLeg("RA-559a", () => "real streamText handed the provider confirmOverride (array, enum = rule.confirm, optional, CONFIRM_OVERRIDE_NOTE) on the 4 gated tools only; ventilation/H2 and the unwrapped calculateIEEE485 have none", async () => ra559a(await setup(), gated!)),
    await runLeg("RA-559b", () => "model temperature 25 over the real-D1 15 °C basis, no confirm: needsConfirmation [temperature 15 -> 25], exact message, engine not run", async () => (await setup(), ra559b(gated!))),
    await runLeg("RA-559c", () => `confirmOverride ["temperature"]: requiredCapacityAh ${String(confirmed?.output?.requiredCapacityAh)}, projectBasisNote "${EXPECTED_NOTE}"; saved sizingTemperatureC still 15`, async () => {
      confirmed = await turnOf(TOOL, CONFIRMED_INPUT);
      return ra559c(confirmed);
    }),
    await runLeg("RA-559d", () => "temperature 15 equal to the project's: computed, no needsConfirmation, no note, overridden []", async () => ra559d(await turnOf(TOOL, EQUAL_INPUT))),
    await runLeg("RA-559e", () => `ungated ${VENT_TOOL} temperatureCelsius 40: computed, no needsConfirmation, note "${VENT_NOTE}"`, async () => ra559e(await turnOf(VENT_TOOL, VENT_INPUT))),
    await runLeg("RA-559f", () => `POST /api/v1/ai/chat with projectId on the preview answered (${chatDetail})`, async () => {
      chatDetail = await ra559f();
      return null;
    }),
    await runLeg("RA-559g", () => "GET /ai-assistant as the owner → 200: the client graph with OverrideConfirmationCard renders on the edge", () => ra553e(BASE_URL, FIXTURE.sessionId)),
  ];
  if (CONFIRM_BROWSER) {
    results.push(await runLeg("RA-559B1", () => "RA-559b's turn persisted via the real writers, resumed in Chromium: confirmation card with the temperature row, no IEEE 485 card or footer, Keep posts the exact reply", async () => {
      await setup();
      return ra559B1({ baseUrl: BASE_URL, session: FIXTURE.sessionId, projectId: PROJECT_ID, steps: gated!.steps });
    }));
  }
  process.exit(results.every(Boolean) ? 0 : 1);
}

void main();
