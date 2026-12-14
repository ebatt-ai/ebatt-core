/**
 * EBATT-983 §8.A Runtime Acceptance (final sprint) — a failed chat tool returns eBatt's sentence,
 * never the provider's error text (#2404, ruling #1125).
 *
 * WHY THE TOOL LEGS RUN IN PROCESS: no HTTP route can produce a tool result without a model turn —
 * POST /api/v1/ai/chat calls the provider before any tool executes. The plan item therefore proves
 * the tools through the same import path the route uses, so the probe imports the real factories
 * exactly as src/app/api/v1/ai/chat/route.ts does and calls execute. Each model leg uses the
 * literal key `ra-983-not-an-api-key`; the provider refuses it with HTTP 401 (`invalid x-api-key`),
 * so no tokens are generated and nothing is billed — the same unbilled-failure pattern as RA-544i.
 *
 *   RA-983a  askClarifyingQuestions  401 -> { error: provider_auth sentence }, log code provider_auth
 *   RA-983b  assessDesignRisk        401 -> same
 *   RA-983c  analyzeProjectSpec      401 -> same
 *   RA-983d  extractBatterySpecs     401 -> { success:false, code:provider_auth, error: sentence }
 *   RA-983e  extractUserBatteryData  over a stub D1/R2, engine 401 -> provider_auth sentence
 *   RA-983f  generateQuoteRequest    throwing DB -> data sentence, log code data_operation
 *   RA-983g  matchManufacturers      throwing DB -> same
 *   RA-983h  recommendProjectBatteries throwing DB -> same
 *   RA-983p  GET /api/v1/ai/tools on the preview -> the preview ENABLES the seven tools. It does
 *            not run the edited catches; the behaviour proof is legs a to h, in process (A2).
 *   RA-983z  console.error restored; the stub DB saw only its own statements and R2 saw one get.
 *
 * A3: when every logged code is `unknown` (no HTTP status came back), the leg detail appends the
 * RA-544i environment hint. The leg stays a FAIL; nothing is skipped, retried or widened.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ai-tool-errors.ts
 */
import * as nodeModule from "node:module";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { failureSentence } from "../src/lib/project-documents/extraction-failure";
import { TOOL_DATA_FAILURE_SENTENCE } from "../src/lib/ai/tool-failure";
import type { AIEnv } from "../src/lib/ai/provider";
import type { AuthedToolActor } from "../src/lib/ai/tools/tool-actor";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const DEADLINE_MS = 60_000;
const PREVIEW_CHARS = 300;
/** Not a secret and not shaped like one (SPEC §8.A). */
const INVALID_KEY = "ra-983-not-an-api-key";
const USER_ID = "ra-983-user";
const PROVIDER_TEXT = /x-api-key|authentication_error|invalid api key|anthropic\.com|\[[A-Za-z_$][\w$]*\]\s/i;
const ENVIRONMENT_HINT =
  " ENVIRONMENT FAILURE? no HTTP status from the provider — check outbound HTTPS to api.anthropic.com from this host";

/** The one-page PDF built in-probe; copied from scripts/lib/ebatt-544-extraction-legs.ts:31-34
 *  (not imported: that library pulls the local-D1 helpers this probe does not need). */
const PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

/** Every tool name the preview must enable (A2: the manifest names, not the fixed catches). */
const PREVIEW_TOOLS = [
  "askClarifyingQuestions",
  "analyzeProjectSpec",
  "assessDesignRisk",
  "extractUserBatteryData",
  "recommendProjectBatteries",
  "generateQuoteRequest",
  "matchManufacturers",
] as const;

const ORIGINAL_CONSOLE_ERROR = console.error;
const probe = createProbe("EBATT-983");

type Json = Record<string, unknown>;

/** A parsed `{ event: "ai_tool_error" }` line the helper wrote. */
function toolErrorLines(lines: string[]): Json[] {
  const found: Json[] = [];
  for (const line of lines) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof parsed === "object" && parsed !== null && (parsed as Json).event === "ai_tool_error") {
      found.push(parsed as Json);
    }
  }
  return found;
}

function clip(value: string): string {
  return value.length > PREVIEW_CHARS ? `${value.slice(0, PREVIEW_CHARS)}…` : value;
}

function arrayBufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Captures `console.error` for one leg and always restores it. */
async function withCapturedLog<T>(run: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]): void => {
    lines.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    return { result: await run(), lines };
  } finally {
    console.error = original;
  }
}

/** Keeps one blocked provider call inside the leg's `# timeout-minutes: 5` budget. */
function withDeadline<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no response within ${DEADLINE_MS} ms`)), DEADLINE_MS);
  });
  return Promise.race([call, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** A model-call catch: provider_auth sentence, no provider text, one model log line. */
function modelFailureVerdict(result: unknown, lines: string[], tool: string): LegVerdict {
  const text = JSON.stringify(result);
  const expected = JSON.stringify({ error: failureSentence("provider_auth") });
  const logged = toolErrorLines(lines);
  const codes = logged.map((line) => line.code);
  const environment = codes.every((code) => code === "unknown") ? ENVIRONMENT_HINT : "";
  const ok = text === expected
    && !PROVIDER_TEXT.test(text)
    && logged.length === 1
    && logged[0].tool === tool
    && logged[0].kind === "model"
    && logged[0].code === "provider_auth";
  return ok ? null : `result=${clip(text)} log=${clip(JSON.stringify(logged))}${environment}`;
}

/** A data catch: data sentence, no caught text, one data log line. */
function dataFailureVerdict(result: unknown, lines: string[], tool: string): LegVerdict {
  const text = JSON.stringify(result);
  const expected = JSON.stringify({ error: TOOL_DATA_FAILURE_SENTENCE });
  const logged = toolErrorLines(lines);
  const ok = text === expected
    && !text.includes("x-api-key")
    && logged.length === 1
    && logged[0].tool === tool
    && logged[0].kind === "data"
    && logged[0].code === "data_operation";
  return ok ? null : `result=${clip(text)} log=${clip(JSON.stringify(logged))}`;
}

/**
 * RA-983p: `ok` when the preview's tool manifest enables all seven names, else the reason.
 * Returns a pass detail instead of a verdict because `probe.leg` prints only failure details;
 * `probe.check` records the A2 wording on the PASS line too (plan §10.5).
 */
async function previewToolsVerdict(): Promise<{ ok: boolean; detail: string }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/tools`,
    { headers: {} },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-983p GET /api/v1/ai/tools" },
  );
  if (res.status !== 200) return { ok: false, detail: `status=${res.status} (expected 200)` };
  let body: unknown;
  try {
    body = JSON.parse(res.text);
  } catch {
    return { ok: false, detail: `body is not JSON: ${clip(res.text)}` };
  }
  const tools = (body as { result?: { tools?: unknown } }).result?.tools;
  if (!Array.isArray(tools)) return { ok: false, detail: "result.tools is not an array" };
  const missing = PREVIEW_TOOLS.filter((name) => !tools.includes(name));
  return missing.length > 0
    ? { ok: false, detail: `the preview does not enable: ${missing.join(", ")}` }
    : { ok: true, detail: `the preview enables these tools: ${PREVIEW_TOOLS.join(", ")}` };
}

/** The empty ES module `server-only` resolves to inside this probe process. */
const EMPTY_MODULE_URL = "data:text/javascript,export {};";

type ResolveHook = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
type RegisterHooks = (hooks: { resolve: ResolveHook }) => unknown;

let serverOnlyStubbed = false;

/**
 * Maps the bare `server-only` specifier to an empty module once per process, before any factory
 * import. Same pattern as scripts/verify-current-map-size.ts:274-296; the factory chain reaches
 * `@/lib/calculations/server/tables/battery-specs`, which does `import "server-only"`.
 */
function stubServerOnly(): void {
  if (serverOnlyStubbed) return;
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
  serverOnlyStubbed = true;
}

interface Factories {
  clarifying: typeof import("../src/lib/ai/tools/clarifying-tools");
  risk: typeof import("../src/lib/ai/tools/risk-tools");
  project: typeof import("../src/lib/ai/tools/project-tools");
  userBattery: typeof import("../src/lib/ai/tools/user-battery-tools");
  quote: typeof import("../src/lib/ai/tools/quote-tools");
  recommendation: typeof import("../src/lib/ai/tools/recommendation-tools");
  datasheet: typeof import("../src/lib/ai/tools/datasheet-tools");
}

/** Dynamic imports only: a static top-level import is hoisted before the hook installs. */
async function loadFactories(): Promise<Factories> {
  const [clarifying, risk, project, userBattery, quote, recommendation, datasheet] = await Promise.all([
    import("../src/lib/ai/tools/clarifying-tools"),
    import("../src/lib/ai/tools/risk-tools"),
    import("../src/lib/ai/tools/project-tools"),
    import("../src/lib/ai/tools/user-battery-tools"),
    import("../src/lib/ai/tools/quote-tools"),
    import("../src/lib/ai/tools/recommendation-tools"),
    import("../src/lib/ai/tools/datasheet-tools"),
  ]);
  return { clarifying, risk, project, userBattery, quote, recommendation, datasheet };
}

interface StubStatement {
  bind(...values: unknown[]): StubStatement;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<{ success: boolean }>;
  all<T = unknown>(): Promise<{ results: T[]; success: boolean }>;
}

/** RA-983e: an in-memory D1 that records each statement and answers the user-battery reads. */
function createUserBatteryDb(recorded: string[]): AIEnv["DB"] {
  const statement = (sql: string): StubStatement => {
    recorded.push(sql);
    const self: StubStatement = {
      bind: () => self,
      first: async <T = unknown>(): Promise<T | null> => {
        if (sql.includes("COUNT(*)")) return { count: 0 } as unknown as T;
        if (sql.includes("SELECT r2_key, filename")) {
          return { r2_key: "project-docs/ra-983/a.pdf", filename: "a.pdf" } as unknown as T;
        }
        return null;
      },
      run: async () => ({ success: true }),
      all: async <T = unknown>() => ({ results: [] as T[], success: true }),
    };
    return self;
  };
  return {
    prepare: (sql: string) => statement(sql),
    batch: async () => [],
    dump: async () => new ArrayBuffer(0),
    exec: async () => ({ count: 0, duration: 0 }),
  } as unknown as AIEnv["DB"];
}

/** RA-983e: an R2 stub whose one object is the one-page PDF; counts gets for RA-983z. */
function createUserBatteryR2(counts: { gets: number }): AIEnv["PROJECT_DOCS"] {
  return {
    get: async () => {
      counts.gets += 1;
      return { arrayBuffer: async () => arrayBufferOf(PDF) };
    },
  } as unknown as AIEnv["PROJECT_DOCS"];
}

/** A data layer that throws an APICallError-shaped object on first use (f/g/h). */
function createThrowingDb(): AIEnv["DB"] {
  const throwOnPrepare = (): never => {
    throw Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
  };
  return {
    prepare: throwOnPrepare,
    batch: async () => [],
    dump: async () => new ArrayBuffer(0),
    exec: async () => ({ count: 0, duration: 0 }),
  } as unknown as AIEnv["DB"];
}

function aiEnv(db: AIEnv["DB"], projectDocs?: AIEnv["PROJECT_DOCS"]): AIEnv {
  return {
    ANTHROPIC_API_KEY: INVALID_KEY,
    DB: db,
    ...(projectDocs ? { PROJECT_DOCS: projectDocs } : {}),
  };
}

function actor(): AuthedToolActor {
  return { userId: USER_ID, tenantId: "ebatt", actor: null };
}

const userBatteryStatements: string[] = [];
const r2Gets = { gets: 0 };

async function main(): Promise<void> {
  stubServerOnly();
  const factories = await loadFactories();

  await probe.leg("983a", async () => {
    const tool = factories.clarifying.createClarifyingTools(aiEnv(createThrowingDb()));
    const { result, lines } = await withCapturedLog(() =>
      withDeadline(
        tool.askClarifyingQuestions.execute!(
          { requirements: {}, missingFields: ["dcVoltage"] },
          { toolCallId: "ra983a", messages: [] },
        ) as unknown as Promise<unknown>,
      ),
    );
    return modelFailureVerdict(result, lines, "askClarifyingQuestions");
  });

  await probe.leg("983b", async () => {
    const tool = factories.risk.createRiskTools(aiEnv(createThrowingDb()));
    const { result, lines } = await withCapturedLog(() =>
      withDeadline(
        tool.assessDesignRisk.execute!(
          { chemistry: "VRLA", systemVoltage: 48, capacityAh: 400 },
          { toolCallId: "ra983b", messages: [] },
        ) as unknown as Promise<unknown>,
      ),
    );
    return modelFailureVerdict(result, lines, "assessDesignRisk");
  });

  await probe.leg("983c", async () => {
    const tool = factories.project.createProjectTools(aiEnv(createThrowingDb()));
    const { result, lines } = await withCapturedLog(() =>
      withDeadline(
        tool.analyzeProjectSpec.execute!(
          { documentText: "48 V DC telecom site, 4 h backup, 400 Ah required." },
          { toolCallId: "ra983c", messages: [] },
        ) as unknown as Promise<unknown>,
      ),
    );
    return modelFailureVerdict(result, lines, "analyzeProjectSpec");
  });

  await probe.leg("983d", async () => {
    const { result, lines } = await withCapturedLog(() =>
      withDeadline(
        factories.datasheet.extractBatterySpecs(INVALID_KEY, arrayBufferOf(PDF), {
          manufacturer_name: "RA-983",
        }),
      ),
    );
    const text = JSON.stringify(result);
    const logged = toolErrorLines(lines);
    const codes = logged.map((line) => line.code);
    const environment = codes.every((code) => code === "unknown") ? ENVIRONMENT_HINT : "";
    const r = result as { success?: unknown; code?: unknown; error?: unknown };
    const ok = r.success === false
      && r.code === "provider_auth"
      && r.error === failureSentence("provider_auth")
      && !PROVIDER_TEXT.test(text)
      && logged.length === 1
      && logged[0].tool === "extractBatterySpecs"
      && logged[0].kind === "model"
      && logged[0].code === "provider_auth";
    return ok ? null : `result=${clip(text)} log=${clip(JSON.stringify(logged))}${environment}`;
  });

  await probe.leg("983e", async () => {
    userBatteryStatements.length = 0;
    r2Gets.gets = 0;
    const env = aiEnv(createUserBatteryDb(userBatteryStatements), createUserBatteryR2(r2Gets));
    const tool = factories.userBattery.createUserBatteryTools(env, USER_ID);
    const { result, lines } = await withCapturedLog(() =>
      withDeadline(
        tool.extractUserBatteryData.execute!(
          { uploadId: "ra-983-upload" },
          { toolCallId: "ra983e", messages: [] },
        ) as unknown as Promise<unknown>,
      ),
    );
    // The engine logs the code (Sprint 1: the tool's !success branch does not re-log), so this
    // leg asserts the returned sentence and the engine's provider_auth log line, not the tool name.
    const text = JSON.stringify(result);
    const expected = JSON.stringify({ error: failureSentence("provider_auth") });
    const logged = toolErrorLines(lines);
    const codes = logged.map((line) => line.code);
    const environment = codes.every((code) => code === "unknown") ? ENVIRONMENT_HINT : "";
    const ok = text === expected
      && !PROVIDER_TEXT.test(text)
      && logged.some((line) => line.kind === "model" && line.code === "provider_auth");
    return ok ? null : `result=${clip(text)} log=${clip(JSON.stringify(logged))}${environment}`;
  });

  await probe.leg("983f", async () => {
    const tool = factories.quote.createQuoteTools(aiEnv(createThrowingDb()), actor());
    const { result, lines } = await withCapturedLog(() =>
      tool.generateQuoteRequest.execute!(
        { sourceType: "manual", sourceData: { calculationType: "manual" } },
        { toolCallId: "ra983f", messages: [], abortSignal: new AbortController().signal },
      ) as unknown as Promise<unknown>,
    );
    return dataFailureVerdict(result, lines, "generateQuoteRequest");
  });

  await probe.leg("983g", async () => {
    const tool = factories.quote.createQuoteTools(aiEnv(createThrowingDb()), actor());
    const { result, lines } = await withCapturedLog(() =>
      tool.matchManufacturers.execute!(
        { chemistry: "VRLA" },
        { toolCallId: "ra983g", messages: [], abortSignal: new AbortController().signal },
      ) as unknown as Promise<unknown>,
    );
    return dataFailureVerdict(result, lines, "matchManufacturers");
  });

  await probe.leg("983h", async () => {
    const tool = factories.recommendation.createRecommendationTools(aiEnv(createThrowingDb()), actor());
    const { result, lines } = await withCapturedLog(() =>
      tool.recommendProjectBatteries.execute!(
        {
          requirements: {
            requiredCapacityAh: 400,
            dcVoltage: 48,
            chemistryPreference: "VRLA",
            backupDuration: { hours: 4, minutes: 0 },
          },
          includeUserBatteries: false,
          maxResults: 5,
        },
        { toolCallId: "ra983h", messages: [] },
      ) as unknown as Promise<unknown>,
    );
    return dataFailureVerdict(result, lines, "recommendProjectBatteries");
  });

  // RA-983p: probe.check, not probe.leg — the leg prints a detail only on failure, and the A2
  // wording ("the preview enables these tools") belongs on the PASS line as well.
  try {
    const { ok, detail } = await previewToolsVerdict();
    probe.check("983p", ok, detail);
  } catch (err) {
    probe.fail("983p", `threw: ${errorText(err)}`);
  }

  await probe.leg("983z", async () => {
    if (console.error !== ORIGINAL_CONSOLE_ERROR) return "console.error was not restored";
    if (r2Gets.gets !== 1) return `R2 stub saw ${r2Gets.gets} get(s), expected 1`;
    const expected = [
      "SELECT COUNT(*) as count FROM user_batteries WHERE user_id = ?",
      "SELECT r2_key, filename FROM project_document_uploads WHERE id = ? AND user_id = ?",
      "INSERT INTO user_datasheet_extractions",
      "UPDATE user_datasheet_extractions SET status = ? WHERE id = ?",
      "UPDATE user_datasheet_extractions SET status = ? WHERE id = ?",
    ];
    const matches = expected.every((needle, index) => (userBatteryStatements[index] ?? "").includes(needle));
    if (!matches || userBatteryStatements.length !== expected.length) {
      return `stub DB statements=${clip(JSON.stringify(userBatteryStatements))}`;
    }
    return null;
  });

  probe.finish();
}

void main().catch((err) => {
  probe.fail("983x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
