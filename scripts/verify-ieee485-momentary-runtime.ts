/**
 * EBATT-396 §8.A runtime acceptance — calculateIEEE485 momentary-load sizing, browser-free gate.
 *
 * End-to-end proof, on a real Workers runtime and a real LLM turn, that the reporter's
 * scenario (#502) no longer oversizes 15.7x. The defect: the system prompt instructed the
 * model to author the `loads[]` duty cycle itself and place the momentary step at t=0, so a
 * 25 kW / 60 s inrush was billed as if it ran for the whole first minute of a fully-loaded
 * 8 h discharge — 2,771 Ah against a correct 176 Ah. Sprints 1-2 moved duty-cycle
 * construction server-side (buildDutyCycleFromSummary) and dropped the `loads` parameter;
 * Sprint 3 removed the instruction. This probe proves the DEPLOYED build behaves that way,
 * which vitest cannot: vitest mocks the Workers runtime and never involves the model.
 *
 * Harness cloned from scripts/verify-dc-ai-tool-runtime.ts — frame contract (:98-119),
 * retry loop (:156-164) and 503 ENVIRONMENT abort (:126-131) reused verbatim. Two
 * deliberate differences from that clone source:
 *   - NO seed script, NO session cookie. `calculateIEEE485` is in the ANON tool set
 *     (src/app/api/v1/ai/chat/route.ts -> createAllTools -> tools/index.ts core), so this
 *     probe runs anonymously. Nothing here is fixture-gated.
 *   - The tool INPUT frame is captured as well as the output: A2 and A5 assert against what
 *     was actually requested, not against a hard-coded echo.
 *
 * Prereqs (local preview — the primary §8.A surface). `npm run preview` is a FULL opennext
 * build, not a dev server — do NOT use it bare here; build once, then preview:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc   # stable binding (EBATT-344)
 *   printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" > .dev.vars      # gitignored; never echo the value
 *   timeout 1200 npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   CHOKIDAR_USEPOLLING=true npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788 &
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ieee485-momentary-runtime.ts
 *   rm -f .dev.vars                                                       # always
 *
 * Deployed fallback (the probe is anonymous and non-mutating, so it is safe against prod;
 * it costs one LLM turn):
 *   BASE_URL=https://ebatt.ai npx tsx scripts/verify-ieee485-momentary-runtime.ts
 *
 * Exit 0 = all gating assertions pass; exit 1 = any gating failure. A 503 "AI service not
 * configured" aborts as an ENVIRONMENT failure (missing ANTHROPIC_API_KEY), never as a code
 * failure — the tester must classify that as NOT RUN, not as a pass and not as a defect.
 */

// This probe imports nothing (unlike verify-dc-ai-tool-runtime.ts, which pulls in a seed
// FIXTURE), so without an export marker TypeScript treats it as a global script and its
// top-level consts collide with the other import-free probes under scripts/ (TS2451/TS2393).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
const TOOL_NAME = "calculateIEEE485";

/** Fast-fail: the documented workerd socket-bind hang must surface as a named error, not a hung shell. */
const CONTRACT_TIMEOUT_MS = 30_000;
const CHAT_TIMEOUT_MS = 120_000;

/** Tool invocation is a model decision — retry only the chat turn. */
const MAX_CHAT_ATTEMPTS = 3;

/** Correct answer for this scenario, pinned deterministically against the real engine in
 *  src/__tests__/calculations/ieee485-momentary-regression.test.ts (`EXPECTED_CAPACITY_AH` =
 *  198, unchanged by EBATT-448 — see that file). The band below is wide because the SCALARS
 *  here are still model-transcribed; only used in log/message text below, never asserted for
 *  equality (A3 tests band membership in `AH_BAND`). This probe is nightly-only
 *  (`ai-probes-nightly.yml`), not part of `ebatt-269-runtime`'s PR gate. */
const EXPECTED_AH = 198;
const AH_BAND: readonly [number, number] = [150, 220];
/** The value the defect produced. Anything at or above this order of magnitude is the bug. */
const OVERSIZE_CEILING_AH = 1000;

/**
 * The reporter's scenario (#502), phrased imperatively to force a single tool call.
 * "VRLA" and "DC" are sent in the template's user-facing casing on purpose — if the
 * server-side normalization (Sprint 2 normalizeBatteryType / Sprint 3 loadType) regresses,
 * this probe catches it.
 */
const CHAT_BODY = {
  messages: [{
    role: "user",
    content:
      "Call the calculateIEEE485 tool now with exactly: system voltage 110 V; " +
      "battery chemistry VRLA; temperature 25 C; design margin 1.15; total " +
      "continuous load 1500 W; autonomy 480 minutes; load type DC; momentary " +
      "load 25000 W; momentary duration 60 seconds.",
  }],
} as const;

type Frame = Record<string, unknown>;
type ToolRead = { input: Record<string, unknown> | null; output: unknown; errorText: string | null; invoked: boolean };
type DutyStep = { description?: unknown; startTime?: unknown; endTime?: unknown; currentA?: unknown };
type ToolOutputProbe = {
  error?: unknown;
  requiredCapacityAh?: unknown;
  dutyCycle?: DutyStep[];
};

async function postChat(payload: unknown, timeoutMs: number): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE_URL}${CHAT_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { status: res.status, text: await res.text() }; // finite stream: buffer, then parse
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`POST ${CHAT_PATH}: no complete response within ${timeoutMs} ms — workerd socket-bind hang signature or network failure`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * SSE text → data frames; pair input/output frames by toolCallId; the LAST non-preliminary
 * tool-output-available paired to the tool wins (exact type match — startsWith("tool-output")
 * would also catch tool-output-error / -denied). tool-output-available carries NO toolName on
 * the installed ai@6, which is why attribution goes through toolCallId.
 */
function readTool(text: string, toolName: string): ToolRead {
  const frames = text
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l !== "data: [DONE]")
    .map((l): Frame | null => { try { return JSON.parse(l.slice(6)) as Frame; } catch { return null; } })
    .filter((f): f is Frame => f !== null);
  const inputFrames = frames.filter((f) => f.type === "tool-input-available" && f.toolName === toolName);
  const callIds = new Set(
    inputFrames.map((f) => f.toolCallId).filter((id): id is string => typeof id === "string"),
  );
  const paired = (f: Frame): boolean => typeof f.toolCallId === "string" && callIds.has(f.toolCallId);
  const outputs = frames.filter((f) => f.type === "tool-output-available" && f.preliminary !== true && paired(f));
  const errorFrame = frames.find((f) => f.type === "tool-output-error" && paired(f));
  const last = outputs.length > 0 ? outputs[outputs.length - 1] : undefined;
  const lastInput = inputFrames.length > 0 ? inputFrames[inputFrames.length - 1].input : undefined;
  return {
    input: typeof lastInput === "object" && lastInput !== null ? (lastInput as Record<string, unknown>) : null,
    output: last ? (last.output ?? null) : null,
    errorText: errorFrame ? String(errorFrame.errorText) : null,
    invoked: callIds.size > 0,
  };
}

function errorTypeOf(text: string): unknown {
  try { return (JSON.parse(text) as { error?: { type?: unknown } }).error?.type; } catch { return null; }
}

/** A missing ANTHROPIC_API_KEY must read as environment, never as code. */
function abortIfUnconfigured(res: { status: number; text: string }): void {
  if (res.status === 503 && res.text.includes("AI service not configured")) {
    console.error("[§8.A] ENVIRONMENT FAILURE (not a code failure): 503 'AI service not configured' — write a real ANTHROPIC_API_KEY into .dev.vars, restart the preview, re-run. Aborting.");
    process.exit(1);
  }
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-396 ${TOOL_NAME} momentary-load runtime acceptance against ${BASE_URL} (anonymous — no session cookie)`);

  // A0 (liveness, NON-GATING): key-free proof this build is deployed and the route is up.
  // Whether the 400 body-validation path precedes the 503 no-key guard is inferred from
  // route ordering, not executed — so a non-400 here is logged, never failed.
  const malformed = await postChat({}, CONTRACT_TIMEOUT_MS);
  abortIfUnconfigured(malformed);
  const a0Ok = malformed.status === 400 && errorTypeOf(malformed.text) === "validation_error";
  console.log(
    `${a0Ok ? "PASS" : "INFO"}  A0 (non-gating): body without 'messages' → 400 validation_error` +
    (a0Ok ? "" : ` — got ${malformed.status} ${malformed.text.slice(0, 300)} (liveness only; not a gating failure)`),
  );

  // A1-A5 (LLM-dependent, ≤3 attempts): an attempt yielding a parsed tool output or a paired
  // tool-output-error ends the loop; a non-2xx is a hard failure (no retry).
  let read: ToolRead = { input: null, output: null, errorText: null, invoked: false };
  let last = { status: 0, slice: "" };
  for (let attempt = 1; attempt <= MAX_CHAT_ATTEMPTS; attempt += 1) {
    const res = await postChat(CHAT_BODY, CHAT_TIMEOUT_MS);
    abortIfUnconfigured(res);
    last = { status: res.status, slice: res.text.slice(0, 300) };
    if (res.status < 200 || res.status >= 300) break;
    read = readTool(res.text, TOOL_NAME);
    if (read.output !== null || read.errorText !== null) break;
    console.log(`[§8.A] attempt ${attempt}/${MAX_CHAT_ATTEMPTS}: 2xx stream but no ${TOOL_NAME} output (invoked: ${String(read.invoked)})`);
  }

  check(
    `A1: a chat turn yields a parsed ${TOOL_NAME} output (≤${MAX_CHAT_ATTEMPTS} attempts)`,
    read.output !== null,
    `lastStatus=${last.status}; invoked=${String(read.invoked)}; errorText=${String(read.errorText)}; body[0..300]=${last.slice}`,
  );

  // Print the captured input unconditionally: a model mis-transcribing the scalars must be
  // distinguishable from a code defect in one read (A3's band assumes faithful transcription).
  console.log(`[§8.A] captured tool input: ${JSON.stringify(read.input)}`);

  const input = read.input ?? {};
  check(
    "A2: the tool input carries NO `loads` key (the deployed schema is the Sprint 2 one, not a stale build)",
    !("loads" in input),
    `input keys = ${JSON.stringify(Object.keys(input))}`,
  );

  const out = (read.output ?? {}) as ToolOutputProbe;
  const ah = Number(out.requiredCapacityAh);
  console.log(`[§8.A] captured requiredCapacityAh: ${String(out.requiredCapacityAh)} (expected ~${EXPECTED_AH})`);

  check(
    `A3: requiredCapacityAh within [${AH_BAND[0]}, ${AH_BAND[1]}] (deterministic pin is ${EXPECTED_AH} Ah)`,
    Number.isFinite(ah) && ah >= AH_BAND[0] && ah <= AH_BAND[1],
    `requiredCapacityAh=${String(out.requiredCapacityAh)}; check the captured input above for a scalar mis-transcription before treating this as a code defect`,
  );

  check(
    `A4: requiredCapacityAh < ${OVERSIZE_CEILING_AH} — the #502 oversize (2,771 Ah) is gone`,
    Number.isFinite(ah) && ah < OVERSIZE_CEILING_AH,
    `requiredCapacityAh=${String(out.requiredCapacityAh)} — at or above this ceiling the original defect has SURVIVED the fix; STOP, do not retry`,
  );

  // A5: the momentary step must sit at the END of the discharge (IEEE 485 worst case), not
  // at t=0. Compared against the autonomy actually requested in the captured input frame.
  const duty = Array.isArray(out.dutyCycle) ? out.dutyCycle : [];
  const tail = duty.length === 2 ? duty[1] : undefined;
  const requestedAutonomy = Number(input.autonomyMinutes);
  check(
    "A5: dutyCycle has 2 steps and the momentary step ends at autonomyMinutes with startTime > 0 (momentary at the END, not t=0)",
    duty.length === 2
      && Number.isFinite(requestedAutonomy)
      && Number(tail?.endTime) === requestedAutonomy
      && Number(tail?.startTime) > 0,
    `dutyCycle=${JSON.stringify(duty)}; requestedAutonomyMinutes=${String(input.autonomyMinutes)}`,
  );

  const hasErrorKey = typeof read.output === "object" && read.output !== null && "error" in read.output;
  check(
    "A6: no error envelope (no `error` key; no paired tool-output-error frame)",
    !hasErrorKey && read.errorText === null,
    `errorKey=${String(hasErrorKey)}; errorText=${String(read.errorText)}; output=${JSON.stringify(read.output)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(`\n[§8.A] all ${TOOL_NAME} momentary-load runtime acceptance assertions passed.`);
}

void main().catch((err: unknown) => {
  console.error(`[§8.A] ABORTED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
