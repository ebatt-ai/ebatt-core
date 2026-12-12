/**
 * EBATT-477 §8.A runtime acceptance — assistant model + prompt-cache prefix.
 *
 * Sprint 5 changed `streamText({ system })` from a per-request MUTATED STRING to
 * a two-element array: a build-time-constant block carrying an Anthropic
 * `cache_control: {type:"ephemeral"}` breakpoint, plus an uncached volatile
 * block. That is a live-edge-shaped change — it is the request the provider
 * serialises, not anything vitest sees — so it needs a real Workers runtime.
 *
 * TWO LEGS, deliberately separated by what they cost:
 *
 *   LEG A (deterministic, no API key, CI-registered, blocking)
 *     The route answers on a real worker and never 500s: the anonymous lane is
 *     reachable, malformed input still 400s, and — when an API key is present —
 *     the two-block `system` array does not produce the converter's
 *     `UnsupportedFunctionalityError`. Leg A CANNOT prove caching.
 *
 *   LEG B (needs a real ANTHROPIC_API_KEY *and* readable worker logs)
 *     Two back-to-back anonymous turns with an identical long prompt; correlate
 *     each response's X-Request-Id to its `ai_chat_usage` log line and assert
 *     turn 2 read the cache. Run by the Tester against a preview with a real
 *     key, or by the Deployer against the deployed worker.
 *
 * NOTE ON THE 401 THAT ISN'T. An earlier draft of the spec asserted that an
 * unauthenticated POST returns 401. It does not, and must not: this route has a
 * first-class ANONYMOUS lane (route.ts `const isAnon = auth.anon`, the anon tool
 * subset, and a 429 anon quota). There is no 401 in the file. Amendments §A-1 /
 * §B-1 / §B-2 were themselves measured anonymously against production, which
 * only works because the anon lane answers 200. Asserting 401 here would fail
 * 100 % of runs against a correctly working route.
 *
 * NOTE ON THE NO-KEY 503. `getAIEnv()` returns null without ANTHROPIC_API_KEY
 * and the route 503s "AI service not configured" BEFORE body validation. CI
 * provides no Anthropic key, so that 503 is the expected CI outcome; it is
 * treated as an ENVIRONMENT condition and reported loudly, exactly as
 * scripts/verify-ebatt-434-tool-payload-unit-runtime.ts already does. It is
 * never silently counted as a pass — the run summary states in plain words
 * which assertions were exercised and which were not.
 *
 * Usage:
 *   npm run preview                                    # real Workers runtime
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-477-assistant-model-runtime.ts
 *
 * Env:
 *   BASE_URL                        default http://localhost:8788
 *   PREVIEW_LOG                     default /tmp/preview.log (Leg B correlation)
 *   EBATT_477_CACHE_LEG_OPTIONAL=1  skip Leg B instead of hard-failing on its
 *                                   missing prerequisites. CI sets this. Any
 *                                   other value and an unrunnable Leg B is a
 *                                   FAILURE — a silent skip is the #785 mode.
 *   EBATT_477_LEG_A_TIMEOUT_MS      default 90000. Per-request bound for Leg A's
 *                                   streamed turn; see LEG_A_TIMEOUT_MS below.
 *
 * Exit 0 = every executed assertion passed; exit 1 = a failure.
 */
import { readFileSync } from "node:fs";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
const PREVIEW_LOG = process.env.PREVIEW_LOG ?? "/tmp/preview.log";
const CACHE_LEG_OPTIONAL = process.env.EBATT_477_CACHE_LEG_OPTIONAL === "1";

/**
 * Leg A: A1 issues a REAL streamed chat turn whenever an ANTHROPIC_API_KEY is
 * configured, and probeFetch buffers the whole SSE body inside this window.
 * Amendment §B-1 measured four consecutive Sonnet 5 turns at 18.9 / 33.7 / 19.3
 * / 27.9 s, so a 30 s bound overruns on roughly one turn in four and throws out
 * of postChat as "probe crashed" — a red gate that says nothing about the code
 * under test. 90 s clears the measured spread and still fits the CI step's
 * `timeout-minutes: 5`. Override with EBATT_477_LEG_A_TIMEOUT_MS.
 */
const LEG_A_TIMEOUT_MS =
  Number.parseInt(process.env.EBATT_477_LEG_A_TIMEOUT_MS ?? "", 10) || 90_000;
/** Leg B: a real Sonnet turn with a large prefix. */
const LEG_B_TIMEOUT_MS = 120_000;

/**
 * Minimum share of turn-2 `inputTokens` that must be cache reads.
 *
 * Amendment §B-2 measured cacheReadTokens = 0 against a ~91 K-token prefix, so
 * the original "> 0" bar is far too weak — a single cached tool definition would
 * clear it while the regression stood. Do NOT lower this to make a run go green;
 * §9 lists relaxing the ratio as a definition-of-failure.
 */
const MIN_CACHE_READ_RATIO = 0.5;

/** Anthropic will not create a cache entry below ~1024 tokens; overshoot it. */
const LONG_PROMPT = `Please give a thorough IEEE 485 sizing walkthrough. ${
  "Explain the aging factor, the temperature correction factor, and the capacity rating factor in detail. ".repeat(
    40,
  )
}`;

const failures: string[] = [];
const notes: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  if (ok) {
    console.log(`  PASS  RA-${name}`);
  } else {
    console.error(`  FAIL  RA-${name} — ${detail}`);
    failures.push(`${name}: ${detail}`);
  }
}

function note(message: string): void {
  console.log(`  NOTE  ${message}`);
  notes.push(message);
}

interface ChatProbe {
  status: number;
  text: string;
  requestId: string | null;
  elapsedMs: number;
}

/** POST a body to the chat route as an ANONYMOUS caller (no cookie header). */
async function postChat(body: unknown, timeoutMs: number, label: string): Promise<ChatProbe> {
  const startedAt = Date.now();
  const res = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    // retries MUST stay 0: a chat POST is non-idempotent (it can persist turns
    // and consumes anon quota), and a retry would corrupt Leg B's turn ordering.
    { timeoutMs, retries: 0, label },
  );
  return {
    status: res.status,
    text: res.text,
    requestId: res.headers.get("X-Request-Id"),
    elapsedMs: Date.now() - startedAt,
  };
}

/** True when the response is the no-ANTHROPIC_API_KEY environment guard. */
function isNoKeyGuard(probe: ChatProbe): boolean {
  return probe.status === 503 && probe.text.includes("AI service not configured");
}

/**
 * Leg A — deterministic, key-free, CI-blocking.
 * @returns whether the AI environment was configured (i.e. Leg A's stronger
 *   assertions actually ran) so the summary can say so honestly.
 */
async function legA(): Promise<boolean> {
  console.log("\nLEG A — route answers on a real worker, never 500 (browser-free)");

  const valid = await postChat(
    { messages: [{ role: "user", content: "What is a VRLA battery?" }] },
    LEG_A_TIMEOUT_MS,
    "EBATT-477 Leg A1",
  );
  const aiEnvConfigured = !isNoKeyGuard(valid);

  // The regression this refactor could plausibly cause is a 500, not a 401.
  check(
    "A1 anonymous POST never 500s",
    valid.status !== 500,
    `got 500: ${valid.text.slice(0, 300)}`,
  );
  check(
    "A1 anonymous lane is not auth-gated (no 401/403)",
    valid.status !== 401 && valid.status !== 403,
    `got ${valid.status} — the anon lane regressed; see route.ts isAnon`,
  );

  if (aiEnvConfigured) {
    check(
      "A1 anonymous POST returns 200 or 429 (anon quota)",
      valid.status === 200 || valid.status === 429,
      `got ${valid.status}: ${valid.text.slice(0, 300)}`,
    );
    // The two-block `system` array is converted inside the provider, i.e. AFTER
    // the response status is chosen, so the error surfaces in the stream body
    // rather than the status line. This is the assertion that actually covers
    // the Sprint 5 change on a live runtime.
    check(
      "A3 two-block system array does not trip the message converter",
      !/UnsupportedFunctionality|Multiple system messages/i.test(valid.text),
      `converter error in the stream body: ${valid.text.slice(0, 500)}`,
    );
  } else {
    note(
      "A1/A3 NOT EXERCISED: 503 'AI service not configured' — no ANTHROPIC_API_KEY " +
        "in this environment (the expected CI posture). The 503 guard fires before " +
        "body validation, so A2 is bounded to 'not 500' here too. Only the " +
        "no-500 / no-401 assertions ran. Re-run with a real key in .dev.vars to " +
        "exercise the system-array conversion.",
    );
  }

  const malformed = await postChat(
    { messages: [{ role: "user" }] },
    LEG_A_TIMEOUT_MS,
    "EBATT-477 Leg A2",
  );
  check(
    "A2 malformed body never 500s",
    malformed.status !== 500,
    `got 500: ${malformed.text.slice(0, 300)}`,
  );
  if (aiEnvConfigured) {
    check(
      "A2 malformed body returns 400",
      malformed.status === 400,
      `got ${malformed.status}: ${malformed.text.slice(0, 300)}`,
    );
  }

  return aiEnvConfigured;
}

interface UsageLine {
  requestId: string;
  model: string;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Find the `ai_chat_usage` line for EXACTLY this requestId.
 *
 * Correlation is by id, never "read the last line": the preview log interleaves
 * every request, and a positional read would happily report another turn's
 * numbers as this turn's proof.
 */
function findUsageLine(logText: string, requestId: string): UsageLine | null {
  for (const line of logText.split("\n")) {
    const start = line.indexOf('{"event":"ai_chat_usage"');
    if (start === -1) continue;
    try {
      const parsed = JSON.parse(line.slice(start)) as UsageLine;
      if (parsed.requestId === requestId) return parsed;
    } catch {
      // A truncated or interleaved log line is not a usage record — skip it.
      // Never swallow this silently at the caller: an unmatched id is a FAIL.
    }
  }
  return null;
}

/** Leg B — the actual cache measurement. Needs a real key and readable logs. */
async function legB(): Promise<void> {
  console.log("\nLEG B — prompt-cache measurement (needs ANTHROPIC_API_KEY + worker logs)");

  // Prerequisite check only — the log is re-read AFTER both turns, because
  // onFinish emits each ai_chat_usage line when its stream ends. Failing here
  // costs nothing; failing after two billed turns wastes them.
  try {
    readFileSync(PREVIEW_LOG, "utf8");
  } catch (err) {
    const detail =
      `cannot read PREVIEW_LOG=${PREVIEW_LOG} (${err instanceof Error ? err.message : String(err)}). ` +
      "Leg B is the ONLY assertion that proves the cache prefix works; without it " +
      "the §8.A Runtime Acceptance for EBATT-477 is NOT met.";
    if (CACHE_LEG_OPTIONAL) {
      note(`LEG B SKIPPED (EBATT_477_CACHE_LEG_OPTIONAL=1): ${detail}`);
      return;
    }
    check("B0 preview log readable", false, detail);
    return;
  }

  // Two anonymous turns with a byte-identical long prefix, back to back so the
  // 5-minute ephemeral TTL cannot expire between them. The anon lane is used
  // deliberately: its tool set is fixed and it carries no pcPreamble or
  // chatContext, giving the cleanest possible prefix-stability test.
  const turns: ChatProbe[] = [];
  for (const n of [1, 2]) {
    const probe = await postChat(
      { messages: [{ role: "user", content: LONG_PROMPT }] },
      LEG_B_TIMEOUT_MS,
      `EBATT-477 Leg B turn ${n}`,
    );
    console.log(`  turn ${n}: status=${probe.status} requestId=${probe.requestId} ${probe.elapsedMs} ms`);
    turns.push(probe);
  }

  for (const [i, probe] of turns.entries()) {
    check(`B1 turn ${i + 1} streamed (200)`, probe.status === 200, `got ${probe.status}: ${probe.text.slice(0, 300)}`);
    check(`B1 turn ${i + 1} carries X-Request-Id`, Boolean(probe.requestId), "header absent — cannot correlate");
  }
  if (failures.length > 0) return;

  // Re-read AFTER both turns: onFinish logs the usage line when the stream ends.
  const finalLog = readFileSync(PREVIEW_LOG, "utf8");
  const usages = turns.map((t) => findUsageLine(finalLog, t.requestId as string));

  usages.forEach((u, i) => {
    check(
      `B2 turn ${i + 1} ai_chat_usage line correlated by requestId`,
      u !== null,
      `no ai_chat_usage line with requestId=${turns[i].requestId} in ${PREVIEW_LOG}`,
    );
  });
  const turn2 = usages[1];
  if (!turn2) return;

  console.log(`  turn 2 usage: ${JSON.stringify(turn2)}`);
  check(
    "B3 turn 2 read the prompt cache (cacheReadTokens > 0)",
    turn2.cacheReadTokens > 0,
    `cacheReadTokens=0 with inputTokens=${turn2.inputTokens} — the prefix is still ` +
      "unstable. Diagnose before shipping any 'caching enabled' claim: (a) is the " +
      "tool set byte-identical across turns; (b) were the turns >5 min apart; " +
      "(c) did the prefix clear Anthropic's ~1024-token minimum.",
  );
  const ratio = turn2.inputTokens > 0 ? turn2.cacheReadTokens / turn2.inputTokens : 0;
  check(
    `B3 cacheReadTokens/inputTokens >= ${MIN_CACHE_READ_RATIO}`,
    ratio >= MIN_CACHE_READ_RATIO,
    `ratio=${ratio.toFixed(3)} (${turn2.cacheReadTokens}/${turn2.inputTokens}) — a partial ` +
      "hit is a failed reorder, not a pass. Do not lower the bar (§9).",
  );
  // Amendment §3 makes wall-clock a reported number, not an assertion: the
  // measured 30-48 s turns were latency-driven and the operator needs the figure,
  // but preview timing is too noisy to gate on here.
  note(`turn wall-clock: ${turns[0].elapsedMs} ms, ${turns[1].elapsedMs} ms (reported, not gated)`);
}

async function main(): Promise<void> {
  console.log(`EBATT-477 §8.A runtime acceptance against ${BASE_URL}`);

  const aiEnvConfigured = await legA();

  if (!aiEnvConfigured) {
    const detail =
      "no ANTHROPIC_API_KEY in this environment (the chat route answered the 503 " +
      "no-key guard), so no real Anthropic turn can be made and the prompt cache " +
      "cannot be measured.";
    if (CACHE_LEG_OPTIONAL) {
      note(`LEG B SKIPPED (EBATT_477_CACHE_LEG_OPTIONAL=1): ${detail}`);
    } else {
      check("B0 ANTHROPIC_API_KEY present", false, detail);
    }
  } else {
    await legB();
  }

  console.log("\n--- SUMMARY ---");
  for (const n of notes) console.log(`NOTE: ${n}`);
  if (failures.length > 0) {
    console.error(`\n${failures.length} assertion(s) FAILED:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    aiEnvConfigured
      ? "All executed assertions passed (Leg A + Leg B as configured above)."
      : "All executed assertions passed — LEG A PARTIAL, LEG B NOT RUN. This run does " +
          "NOT prove the prompt cache works; see the NOTE lines.",
  );
}

void main().catch((err) => {
  console.error(`EBATT-477 §8.A probe crashed: ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
