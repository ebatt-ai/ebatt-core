/**
 * EBATT-553 §8.A Runtime Acceptance — the Assistant must not silently override held sizing
 * inputs (#1239 parts 1, 2, 4), proven with the REAL ai@6.0.69 `streamText`, the REAL tool
 * factories and the REAL IEEE 485 engine over REAL local D1 (the SQLite the preview serves).
 *
 * WHY THIS PROBE EXISTS. The unit suite (src/__tests__/ai/held-input-model-facing.test.ts) mocks
 * `ai` and the IEEE 485 engine and runs on a literal record. Here the schema a provider receives
 * is read from what the real `streamText` hands a `MockLanguageModelV3` in `options.tools`, the
 * record is loaded through `loadProjectRecord` from a seeded `project_contexts` row, and the
 * tool output comes from the real engine, read back from `onFinish`'s `event.steps` (RA-536a).
 *
 * WHY THE CHAT POST IS ONLY A BUNDLE SMOKE. CI binds no `ANTHROPIC_API_KEY`, so
 * `POST /api/v1/ai/chat` returns 503 before any tool runs (RA-542c precedent). RA-553d proves only
 * that the Worker bundle with the changed wrapper loads on workerd and answers without a 5xx other
 * than the unconfigured-key 503.
 *
 * LEGS BY SPRINT. Sprint 1: RA-553a (no held-key default in the provider schema; the unwrapped set
 * keeps temperature's default 25 and leaves designMargin unset — EBATT-914 moved the per-chemistry
 * default into `resolveDesignMargin`), RA-553b (a model 25 °C over the project's 15 °C, confirmed with `confirmOverride`
 * (EBATT-559), is written as `projectBasisNote`), RA-553c (control: omitted, the 15 °C basis sizes
 * larger), RA-553d (bundle smoke). Sprint 2: RA-553e (GET /ai-assistant → 200, the client graph with
 * ProjectBasisNote renders on the edge) and the opt-in RA-553B1 (BASIS_BROWSER=1; Chromium; Tester-run,
 * CI has none): RA-553b's turn persisted through the real writers and resumed in a browser shows the
 * note under the IEEE 485 card. Both live in scripts/lib/ebatt-553-basis-browser-leg.ts, part of this artefact.
 *
 * SERVER-ONLY STUB. `calculation-tools` imports the IEEE 485 engine, which is `import 'server-only'`.
 * `stubServerOnly()` (scripts/lib/ebatt-552-legs.ts, Node >= 22.15) maps that bare specifier to an
 * empty module in this process only, and the tool modules are imported dynamically after it.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-553<x>` / `FAIL  RA-553<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. No `.github/ra-floor.json` edit.
 *
 * NEVER SELF-SKIPS. A failed seed prints every leg as FAIL and exits 1. A module that fails to
 * import or an unreachable preview fails that leg; the later legs still run.
 *
 * FIXTURE. Seeds its own 108 VDC / VRLA / 480 min / 15 °C project (fixed id, delete-then-insert,
 * idempotent), owned by the runtime-acceptance fixture user. Not deleted afterwards.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npm run preview   # RA-553d/e/B1 need it on BASE_URL (default http://localhost:8788)
 *        npm run verify -- ebatt-553-held-input-override-runtime
 *        BASIS_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-553-held-input-override-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { streamText, stepCountIs, type ToolSet } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { localDb, runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { stubServerOnly } from "./lib/ebatt-552-legs";
import { probeFetch } from "./lib/probe-fetch";
import { ra553B1, ra553e } from "./lib/ebatt-553-basis-browser-leg";
import type { AIEnv } from "../src/lib/ai/provider";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BROWSER = process.env.BASIS_BROWSER === "1";
const DEFAULT_LEGS = ["RA-553a", "RA-553b", "RA-553c", "RA-553d", "RA-553e"] as const;
type Leg = (typeof DEFAULT_LEGS)[number] | "RA-553B1";
const LEGS: readonly Leg[] = BROWSER ? [...DEFAULT_LEGS, "RA-553B1"] : DEFAULT_LEGS;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PROJECT_ID = "553e0000-0000-4000-8000-000000000001";
const SIZING = {
  sizingTemperatureC: 15, designMarginFactor: 1.15, agingFactor: 1.25, endOfDischargeVpc: 1.85, designLifeYears: null,
};
const MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };
const OVERRIDE_INPUT = { ...MODEL_INPUT, temperature: 25, confirmOverride: ["temperature"] };
const EXPECTED_NOTE = "Used sizing temperature 25 °C instead of the project's 15 °C.";
const TOOL = "calculateIEEE485";

const json = (v: unknown): string => sqlText(JSON.stringify(v));

/** The SPEC §8.A row: the 542 seed's columns that carry these values (the rest take their defaults). */
function seedSql(): string {
  const id = sqlText(PROJECT_ID);
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id = ${id};
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code, stage,
  stage_statuses_json, system_voltage_v, backup_time_minutes, temperature_range_json,
  chemistry_preference, sizing_inputs_json)
VALUES (${id}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, 'EBATT-553 Held Override 108 VDC',
  'battery', 'E2E-553', 9, '{}', 108, 480, ${json({ min: 15, max: 30 })}, 'VRLA', ${json(SIZING)});
SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${id};`.trim();
}

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P : never;
type CallOptions = Parameters<MockLanguageModelV3["doStream"]>[0];
interface ProviderTool { type: string; name: string; inputSchema?: { properties?: Record<string, Record<string, unknown>>; required?: string[] } }
/** `steps` is the real `onFinish` event.steps; RA-553B1 persists them through `collectTurnParts`. */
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
const toolStep = (input: Record<string, unknown>): StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "tool-call", toolCallId: "call-553", toolName: TOOL, input: JSON.stringify(input) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
];

/**
 * One real streamText turn over a scripted model. Function-form doStream ON PURPOSE (RA-536a):
 * it records the provider-level `options.tools` of the first step and serves the steps in order.
 */
async function runTurn(tools: ToolSet, input: Record<string, unknown> | null): Promise<Turn> {
  const steps = input ? [toolStep(input), PROSE_STEP] : [PROSE_STEP];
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
  rules: Readonly<Record<string, { optional?: readonly string[] }>>;
  note: string;
}

/** The real factories, wrapped exactly as route.ts:500 wraps them for an owned projectId. */
async function harness(): Promise<Harness> {
  stubServerOnly();
  const [{ createCalculationTools }, { createBatteryTools }, { createDesignTools }, held] = await Promise.all([
    import("../src/lib/ai/tools/calculation-tools"),
    import("../src/lib/ai/tools/battery-tools"),
    import("../src/lib/ai/tools/design-tools"),
    import("../src/lib/ai/tools/project-held-inputs"),
  ]);
  const env = { DB: {} } as unknown as AIEnv;
  const plain = {
    ...createCalculationTools(env, { userId: undefined, tenantId: FIXTURE.tenantId, actor: null }),
    ...createBatteryTools(env, { userId: FIXTURE.userId, tenantId: FIXTURE.tenantId, actor: null }),
    ...createDesignTools(env, { userId: FIXTURE.userId, tenantId: FIXTURE.tenantId, actor: null }, PROJECT_ID),
  } as unknown as ToolSet;
  const wrapped = held.withProjectHeldInputs(plain, () => held.loadProjectRecord(localDb(), PROJECT_ID, FIXTURE.userId));
  return { plain, wrapped, rules: held.HELD_INPUT_RULES, note: held.HELD_KEY_NOTE };
}

const propsOf = (tools: ProviderTool[], name: string): Record<string, Record<string, unknown>> | undefined =>
  tools.find((t) => t.name === name)?.inputSchema?.properties;

/** RA-553a: every held key in the wrapped provider tools; then the unwrapped non-vacuity check. */
async function ra553a(h: Harness, wrappedTurn: Turn): Promise<string | null> {
  const ruled = Object.entries(h.rules).filter(([, r]) => (r.optional?.length ?? 0) > 0);
  if (ruled.length !== 6) return `expected 6 rules with held keys, found ${ruled.length}`;
  for (const [name, rule] of ruled) {
    const tool = wrappedTurn.providerTools.find((t) => t.name === name);
    if (!tool?.inputSchema?.properties) return `wrapped turn handed the provider no schema for ${name}`;
    for (const key of rule.optional ?? []) {
      const prop = tool.inputSchema.properties[key];
      if (!prop) return `${name}.${key} missing from the provider schema`;
      if ("default" in prop) return `${name}.${key} still has default ${JSON.stringify(prop.default)}`;
      if ((tool.inputSchema.required ?? []).includes(key)) return `${name}.${key} is required`;
      if (!String(prop.description ?? "").includes(h.note)) return `${name}.${key} description lacks HELD_KEY_NOTE`;
    }
  }
  const plain = propsOf((await runTurn(h.plain, null)).providerTools, TOOL);
  // EBATT-914 removed designMargin's `.default(1.15)`: the per-chemistry default (1.10 lithium,
  // 1.15 lead-acid/NiCd) now comes from `resolveDesignMargin`, so the unwrapped tool leaves the key
  // without a default. temperature keeps its 25 °C default — that pair is the non-vacuity evidence.
  if (plain?.temperature?.default !== 25 || !plain?.designMargin || "default" in plain.designMargin) {
    return `non-vacuity: unwrapped ${TOOL} temperature default ${JSON.stringify(plain?.temperature?.default)} (expected 25) / designMargin default ${JSON.stringify(plain?.designMargin?.default)} (expected none)`;
  }
  return null;
}

/** RA-553b: the override turn's tool output. */
function ra553b(turn: Turn): string | null {
  const out = turn.output;
  if (!out) return `no tool-result (${turn.detail})`;
  const overridden = (out.projectBasis as { overridden?: unknown } | undefined)?.overridden;
  if (!isDeepStrictEqual(overridden, [{ key: "temperature", project: 15, used: 25 }])) {
    return `projectBasis.overridden ${JSON.stringify(overridden)}`;
  }
  if (out.projectBasisNote !== EXPECTED_NOTE) return `projectBasisNote ${JSON.stringify(out.projectBasisNote)}`;
  if (!Number.isFinite(out.requiredCapacityAh)) return `requiredCapacityAh ${String(out.requiredCapacityAh)} (${turn.detail})`;
  return null;
}

/** RA-553c: the control turn (temperature omitted) against RA-553b's output. */
function ra553c(turn: Turn, override: Turn): string | null {
  const out = turn.output;
  const prior = override.output;
  if (!out || !prior) return `no tool-result (control: ${turn.detail}; override: ${override.detail})`;
  if ("projectBasisNote" in out) return `unexpected projectBasisNote ${JSON.stringify(out.projectBasisNote)}`;
  const from = (out.projectBasis as { fromProject?: string[] } | undefined)?.fromProject ?? [];
  if (!from.includes("temperature")) return `projectBasis.fromProject ${JSON.stringify(from)} lacks temperature`;
  const tf = [out.temperatureFactor, prior.temperatureFactor] as number[];
  const ah = [out.requiredCapacityAh, prior.requiredCapacityAh] as number[];
  if (!(tf[0] > tf[1]) || !(ah[0] > ah[1])) {
    return `15 °C basis not larger: temperatureFactor ${tf[0]} vs ${tf[1]}, requiredCapacityAh ${ah[0]} vs ${ah[1]}`;
  }
  return null;
}

/** PASS detail for RA-553d, or throws with the reason the route did not answer. */
async function ra553d(): Promise<string> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/chat`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ebatt_session=${FIXTURE.sessionId}` },
      body: JSON.stringify({ messages: [{ role: "user", content: "EBATT-553 RA-553d bundle probe" }], projectId: PROJECT_ID }),
    },
    { retries: 0, label: "EBATT-553 RA-553d POST /api/v1/ai/chat" },
  );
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
    const seeded = runSql(seedSql());
    if (Number(seeded[0]?.n) !== 1) failAll(`seed did not leave exactly one fixture row (${JSON.stringify(seeded)})`);
  } catch (err) {
    failAll(`seed failed: ${reasonOf(err)}`);
  }
  let h: Harness | null = null;
  let override: Turn | null = null;
  let control: Turn | null = null;
  const setup = async (): Promise<string | null> => {
    h ??= await harness();
    override ??= await runTurn(h.wrapped, OVERRIDE_INPUT);
    return null;
  };
  let chatDetail = "";
  const results = [
    await runLeg("RA-553a", () => "real streamText handed the provider all 6 wrapped tools' held keys with no default, not required, with HELD_KEY_NOTE; unwrapped calculateIEEE485 keeps temperature's 25 °C default and no designMargin default (per-chemistry, resolveDesignMargin)", async () => (await setup()) ?? ra553a(h!, override!)),
    await runLeg("RA-553b", () => `model temperature 25 over the real-D1 15 °C basis: overridden [temperature 15 -> 25], projectBasisNote "${EXPECTED_NOTE}", requiredCapacityAh ${String(override?.output?.requiredCapacityAh)}`, async () => (await setup()) ?? ra553b(override!)),
    await runLeg("RA-553c", () => `control (temperature omitted): no note, temperature from project, temperatureFactor ${String(control?.output?.temperatureFactor)} > ${String(override?.output?.temperatureFactor)}, requiredCapacityAh ${String(control?.output?.requiredCapacityAh)} > ${String(override?.output?.requiredCapacityAh)}`, async () => {
      const problem = await setup();
      if (problem) return problem;
      control = await runTurn(h!.wrapped, MODEL_INPUT);
      return ra553c(control, override!);
    }),
    await runLeg("RA-553d", () => `POST /api/v1/ai/chat with projectId on the preview answered (${chatDetail})`, async () => {
      chatDetail = await ra553d();
      return null;
    }),
    await runLeg("RA-553e", () => "GET /ai-assistant as the owner → 200: the client graph with ProjectBasisNote renders on the edge", () => ra553e(BASE_URL, FIXTURE.sessionId)),
  ];
  if (BROWSER) {
    results.push(await runLeg("RA-553B1", () => `RA-553b's turn persisted via the real writers, resumed in Chromium: note "${EXPECTED_NOTE}" visible under the IEEE 485 card`, async () => {
      const problem = await setup();
      if (problem) return problem;
      return ra553B1({ baseUrl: BASE_URL, session: FIXTURE.sessionId, projectId: PROJECT_ID, steps: override!.steps, expectedNote: EXPECTED_NOTE });
    }));
  }
  process.exit(results.every(Boolean) ? 0 : 1);
}

void main();
