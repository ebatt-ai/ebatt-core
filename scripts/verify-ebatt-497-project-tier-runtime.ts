/**
 * EBATT-497 §8.A runtime acceptance — Leg A, the browser-free no-500 bound on
 * the project-scoped chat route.
 *
 * WHAT THIS PROBE PROVES, AND WHAT IT DOES NOT.
 *
 * EBATT-497 Sprint 2 moves the chat route's project tool tier from the
 * `workflowId` gate onto `projectId`, which takes a production project-scoped
 * request from 34 registered tools to 62. The plausible regression from that
 * change is a tool factory throwing during map assembly — which surfaces as an
 * HTTP 500 on EVERY project-scoped chat, and which every vitest mock in
 * `src/__tests__/ai/chat-route.test.ts` would pass (the drawings-500 / #304
 * class, `.claude/rules/quality-gates.md`). RA-1 and RA-2 are exactly that
 * bound and nothing more.
 *
 * They are NOT a registration claim. `getAIEnv()` (src/lib/ai/provider.ts)
 * returns `null` when either `DB` or `ANTHROPIC_API_KEY` is absent, and the
 * route answers `503 "AI service not configured"` on that BEFORE
 * authentication, body validation, or any tool assembly. `e2e-runtime-
 * acceptance.yml` binds no Anthropic key by design, so in CI this probe cannot
 * observe the tool map at all. RA-3 exists to say so in the probe's own output
 * rather than leave a reader to infer it from a green tick.
 *
 * LEG B (RA-4/RA-5/RA-6) IS IMPLEMENTED BELOW as of EBATT-497 Sprint 3, behind
 * `EBATT_497_LIVE_LEG=1`. It needs a real `ANTHROPIC_API_KEY` and asserts the
 * things Leg A cannot. It is SPLIT BY OBSERVABILITY, and the split is not a
 * convenience — it is the difference between a verdict and a fabrication:
 *
 *   - RA-4 — MACHINE-ASSERTED. A project-scoped turn phrased to trigger the
 *     tier ("list my uploaded documents for this project") yields an SSE
 *     `tool-input-available` frame naming a project-tier tool, and NO
 *     `NoSuchToolError`. This is the owner's defect (#961) as a machine check.
 *   - RA-5 — `OBSERVE` ONLY. `ai_tools_registered` (`hasProject`, `toolCount`)
 *     is a WORKER LOG LINE. An HTTP client cannot read another process's
 *     stdout, so this probe prints the request id and the exact command to run,
 *     and the operator pastes the observed line into the handoff. Printing
 *     `PASS RA-5` from an HTTP response alone would assert something never
 *     observed — the EBATT-483 claim-mismatch failure mode.
 *   - RA-6 — `OBSERVE` ONLY, same reason: `ai_chat_usage.inputTokens` and
 *     `stream_metrics.ttftMs` are Worker log lines too. The probe reports its
 *     own CLIENT-SIDE wall-clock as a labelled proxy and never passes it off as
 *     the Worker's `ttftMs`.
 *
 * Do NOT write a second probe file — extend this one.
 *
 * Node's `fetch` sends no Origin header, so this is immune to the wrangler-route
 * Host/Origin simulation that 403s in-browser session-auth POSTs
 * (No-Smoke/iwo-dbos-stack#46). No Chromium and no `opennext build` here: the
 * preview is started ONCE by the workflow and every probe reads BASE_URL.
 *
 *   npm run preview           # or preview:local
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-ebatt-497-project-tier-runtime.ts
 *
 * Exit 0 = all executed assertions pass; exit 1 = a failure.
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8787";
const CHAT_PATH = "/api/v1/ai/chat";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const LIVE_LEG = process.env.EBATT_497_LIVE_LEG === "1";

/** The 503 the route returns from its no-key guard, before any tool assembly. */
const NO_KEY_STATUS = 503;

/**
 * Statuses the chat route may legitimately answer with. Anything outside this
 * set — 500 above all — is a finding, not a tolerable variation:
 *   200 streamed, 400 validation, 401 auth, 429 rate limit, 503 no key.
 */
const ALLOWED_STATUSES = new Set([200, 400, 401, 429, NO_KEY_STATUS]);

/**
 * The shape the production transport sends (useBatteryAssistantState
 * .prepareSendMessagesRequest): `messages` + `projectId`, never `workflowId`.
 * Sending the real shape is the point — a `workflowId` here would exercise the
 * lane the defect never touched.
 *
 * `FIXTURE.projectId` is owned by `FIXTURE.userId`, so when the seed has run the
 * request also exercises the real `getProjectContext` lookup. It degrades
 * safely: the route logs and continues when the lookup finds nothing, and
 * `hasProject` keys off the STRING, so the 62-tool assembly path runs either
 * way — which is why Leg A is seedless in substance.
 */
const PROJECT_SCOPED_BODY = {
  messages: [{ role: "user", content: "What did you extract from my spec?" }],
  projectId: FIXTURE.projectId,
} as const;

/** `messages` absent — the route's first validation branch. */
const MALFORMED_BODY = { notMessages: true } as const;

/**
 * Leg B's turn. Phrased to make `listProjectDocuments` the obvious tool — the
 * §3 owner journey's "what did you extract?" is deliberately NOT reused here,
 * because it is ambiguous between the document tools and plain prose.
 */
const LIVE_LEG_BODY = {
  messages: [
    { role: "user", content: "list my uploaded documents for this project" },
  ],
  projectId: FIXTURE.projectId,
} as const;

/**
 * Project-tier tools whose registration the LIVE_LEG_BODY phrasing can plausibly
 * demonstrate. A DELIBERATE SUBSET of `PROJECT_TIER_TOOL_NAMES`
 * (src/lib/ai/tools/index.ts), not a copy of it: only these are reachable from
 * "list my uploaded documents", and RA-4 is satisfied by ANY ONE of them.
 *
 * Duplicated rather than imported because the tools barrel is `import
 * 'server-only'` and throws under `tsx`. The exact tier partition is pinned by
 * `src/__tests__/ai/tool-tier-registry.test.ts` (T2), which DOES read the
 * factories; this list only needs to stay a subset of it.
 */
const RA4_ACCEPTED_TOOL_NAMES = new Set([
  "listProjectDocuments",
  "interpretProjectDocument",
  "searchProjectDocuments",
  "getProjectSummary",
  "retryDocumentExtraction",
]);

/** §7.1 reporting thresholds for RA-6. Not assertions — the operator judges. */
const RA6_INPUT_TOKEN_RISE_BUDGET = 8_000;

/** A chat completion is far slower than Leg A's 20 s default. */
const LIVE_LEG_TIMEOUT_MS = 120_000;

interface ProbeResult {
  status: number;
  snippet: string;
}

async function post(payload: unknown, label: string, cookie?: string): Promise<ProbeResult> {
  // #557: bounded, and NON-retrying. A chat POST appends a turn when it
  // succeeds, so a transport retry would both double-write and turn one verdict
  // into an ambiguous burst. An HTTP response — including a 500 — is the datum.
  const res = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(payload),
    },
    { label: `§8.A ebatt-497 ${label} POST ${CHAT_PATH}` },
  );
  return { status: res.status, snippet: res.text.slice(0, 300) };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResult): string {
  return `got ${r.status} ${r.snippet}`;
}

/** One decoded SSE `data:` frame that carried a recognisable part type. */
interface SseFrame {
  type: string;
  toolName?: string;
}

/**
 * Decode the `ai@6` UI-message-stream wire format: `data: {"type":"…",…}\n\n`,
 * terminated by `data: [DONE]`. Total — never throws; an unparseable frame is
 * skipped rather than failing the run, because a decode bug here must not be
 * reported as a missing tool call.
 */
function parseSseFrames(body: string): SseFrame[] {
  const frames: SseFrame[] = [];
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.startsWith("data:")) continue;
    const payload = line.slice("data:".length).trim();
    if (payload === "" || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload) as { type?: unknown; toolName?: unknown };
      if (typeof parsed.type !== "string") continue;
      frames.push({
        type: parsed.type,
        toolName: typeof parsed.toolName === "string" ? parsed.toolName : undefined,
      });
    } catch {
      // A frame split across a chunk boundary. Node's fetch buffers the whole
      // body here so this is not expected; skipping can only under-count.
    }
  }
  return frames;
}

/**
 * RA-4/RA-5/RA-6. Returns nothing — it reports through `check()` and `console.log`.
 *
 * NON-RETRYING BY DESIGN, like `post()` above: a chat POST that succeeds appends
 * a turn to the thread, so an internal retry would both double-write and turn
 * one verdict into an ambiguous burst. If RA-4 comes back inconclusive, the
 * OPERATOR reruns the probe, having read why.
 */
async function runLegB(): Promise<void> {
  console.log(`\n[§8.A] Leg B (RA-4/RA-5/RA-6) against ${BASE_URL}`);

  const startedAt = Date.now();
  const res = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify(LIVE_LEG_BODY),
    },
    {
      label: "§8.A ebatt-497 Leg B project-scoped chat turn",
      timeoutMs: LIVE_LEG_TIMEOUT_MS,
    },
  );
  const elapsedMs = Date.now() - startedAt;
  const requestId = res.headers.get("x-request-id") ?? "(not exposed)";

  // Leg B is meaningless without a key or a session: the route answers before
  // tool assembly in both cases. Say which, and FAIL — the operator asked for
  // Leg B explicitly with EBATT_497_LIVE_LEG=1, so a skip here would be a
  // silent non-run of the leg that closes this spec.
  if (res.status !== 200) {
    const why =
      res.status === NO_KEY_STATUS
        ? "no ANTHROPIC_API_KEY is bound — the route answered from its 503 no-key " +
          "guard, BEFORE tool assembly. Bind a real key in .dev.vars (preview) or " +
          "run Leg B against the deployed Worker with BASE_URL=https://ebatt.ai."
        : res.status === 401
          ? "the FIXTURE session did not authenticate — run the design-studio seed " +
            "first, or Leg B exercises the anon lane instead of the project tier."
          : "unexpected status.";
    check(
      "RA-4: project-scoped turn reaches tool assembly",
      false,
      `${res.status} — ${why} Body: ${res.text.slice(0, 300)}`,
    );
    return;
  }

  const frames = parseSseFrames(res.text);
  const toolCallFrames = frames.filter((f) => f.type === "tool-input-available");
  const toolNames = [...new Set(toolCallFrames.map((f) => f.toolName ?? "(unnamed)"))];
  const matched = toolNames.filter((n) => RA4_ACCEPTED_TOOL_NAMES.has(n));

  // RA-4(b) — DETERMINISTIC. NoSuchToolError is what the model calling an
  // advertised-but-unregistered tool looks like on the wire: it is #961's
  // user-visible symptom, and it does not depend on which tool the model chose.
  check(
    "RA-4b: the stream contains no NoSuchToolError",
    !res.text.includes("NoSuchToolError"),
    `the model called a tool the route did not register — this is #961. ` +
      `Tool frames seen: ${toolNames.join(", ") || "none"}.`,
  );

  // RA-4(a) — MODEL-DEPENDENT. The model may answer in prose without calling a
  // tool. That is NOT a pass: it is an inconclusive run, and saying so is the
  // whole point. Do not weaken this to (b)-only and call the spec verified.
  check(
    "RA-4a: a tool-input-available frame names a project-tier tool",
    matched.length > 0,
    toolCallFrames.length === 0
      ? `INCONCLUSIVE, NOT A FAILURE OF THE FIX — the model answered without ` +
        `calling any tool, so this run observed nothing about registration. ` +
        `RERUN. If two runs are inconclusive, reword LIVE_LEG_BODY toward an ` +
        `unambiguous listProjectDocuments trigger and record the change. ` +
        `Frame types seen: ${[...new Set(frames.map((f) => f.type))].join(", ")}.`
      : `the model called ${toolNames.join(", ")}, none of which is in ` +
        `RA4_ACCEPTED_TOOL_NAMES (${[...RA4_ACCEPTED_TOOL_NAMES].join(", ")}). ` +
        `If the tool it chose is genuinely project-tier, add it to that set; if ` +
        `it is a core tool, the turn did not exercise the project tier — reword.`,
  );

  // RA-5 / RA-6 — OBSERVE. Both read Worker log lines this process cannot see.
  console.log(
    `\nOBSERVE RA-5 — requestId=${requestId}\n` +
      `      The registration claim lives in a WORKER LOG LINE, not this response.\n` +
      `      Find it and paste it into the handoff:\n` +
      `        npx wrangler tail --format=json | grep '"event":"ai_tools_registered"'\n` +
      `        (preview: grep the 'npm run preview' console for the same string)\n` +
      `      Expected for this request: "hasProject":true, ` +
      `"toolCount">=60.\n` +
      `      A run that does not record the observed toolCount has NOT discharged RA-5.`,
  );
  console.log(
    `\nOBSERVE RA-6 — client-side wall clock for the whole turn: ${elapsedMs} ms.\n` +
      `      THIS IS A PROXY, NOT the Worker's ttftMs: it is total buffered ` +
      `request time measured here, and it includes network and full-body read.\n` +
      `      The real numbers are Worker log lines — record BOTH:\n` +
      `        "event":"ai_chat_usage"   → inputTokens (and cacheReadTokens)\n` +
      `        "event":"stream_metrics"  → ttftMs\n` +
      `      §7.1 thresholds: report a finding if inputTokens rose by more than ` +
      `~${RA6_INPUT_TOKEN_RISE_BUDGET} against the pre-Sprint-2 baseline, or ttftMs ` +
      `regressed by more than 20%.\n` +
      `      Sprint 2 took the tool payload 34 -> 62 tools; Sprint 3 makes the ` +
      `project-lane PROMPT shorter, so the two partly offset. Neither has been ` +
      `measured — report the numbers even if they look fine.`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-497 project-tier runtime acceptance (Leg A) against ${BASE_URL}`);

  // The cookie is the seeded FIXTURE session. Whether it RESOLVES to a signed-in
  // user is not observable from a status code, so nothing below claims it did.
  const scoped = await post(PROJECT_SCOPED_BODY, "project-scoped", COOKIE);
  const noKeyGuard = scoped.status === NO_KEY_STATUS;

  // RA-1 — the #304-class bound. A project-scoped POST to the real Worker must
  // never 500: that is what a factory throwing during the now-62-tool assembly
  // would look like, and it is invisible to the unit layer.
  check(
    "RA-1: project-scoped POST { messages, projectId } never returns 500",
    scoped.status !== 500 && ALLOWED_STATUSES.has(scoped.status),
    `${slice(scoped)} (allowed: ${[...ALLOWED_STATUSES].join(", ")})`,
  );

  // RA-2 — a contract failure is a 4xx, never a 500. When the no-key guard is
  // active the route answers 503 before validation is ever reached, so the
  // `=== 400` half is not assertable; the never-500 half always is.
  const malformed = await post(MALFORMED_BODY, "malformed");
  if (noKeyGuard) {
    check(
      "RA-2: malformed body never returns 500 (400-exactness not assertable under the 503 no-key guard)",
      malformed.status !== 500 && ALLOWED_STATUSES.has(malformed.status),
      slice(malformed),
    );
  } else {
    check(
      "RA-2: malformed body returns 400 validation_error, never 500",
      malformed.status === 400,
      slice(malformed),
    );
  }

  // RA-3 — say out loud what this run did and did not exercise, and fail if the
  // two requests disagree about whether the key was present. A split verdict
  // means the environment changed mid-run, which makes both legs above
  // uninterpretable rather than merely weaker.
  const bothAgree = noKeyGuard === (malformed.status === NO_KEY_STATUS);
  check(
    "RA-3: the no-key determination is consistent across both requests",
    bothAgree,
    `project-scoped=${scoped.status}, malformed=${malformed.status} — one hit the 503 guard and the other did not`,
  );
  if (noKeyGuard) {
    console.log(
      "      NO ANTHROPIC KEY BOUND: the route answered 503 from its no-key guard, " +
        "BEFORE authentication, body validation and tool assembly. " +
        "TOOL REGISTRATION WAS NOT EXERCISED BY THIS RUN. " +
        "Leg A green here means the edge answers and did not crash — it is NOT " +
        "evidence that the project tier is registered. Only Leg B (RA-4/5/6) " +
        "proves that, and Leg B does not run in CI.",
    );
  } else {
    console.log(
      "      A key was bound, so the request reached tool assembly and RA-1 " +
        "bounds it against a 500. This still does not enumerate the tool map: " +
        "registration is asserted only by Leg B (RA-4/5/6).",
    );
  }

  // Leg B — opt-in. When it is off, print an explicit skip rather than staying
  // quiet, so a CI reader sees the gap instead of assuming the spec is covered.
  if (LIVE_LEG) {
    await runLegB();
  } else {
    console.log(
      "\nSKIPPED: RA-4 (tool-input-available frame, no NoSuchToolError), " +
        "RA-5 (ai_tools_registered hasProject/toolCount), RA-6 (inputTokens + ttftMs " +
        "vs the §7.1 thresholds) — Leg B is implemented but OFF. It needs a real " +
        "ANTHROPIC_API_KEY and EBATT_497_LIVE_LEG=1, neither of which CI binds.",
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all executed EBATT-497 Leg A runtime acceptance assertions passed.");
}

void main();
