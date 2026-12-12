/**
 * EBATT-300 §8.A runtime acceptance — optimizeRackLayout chat tool, browser-free gate.
 *
 * End-to-end proof that a real LLM chat turn on a real Workers runtime invokes the
 * optimizeRackLayout tool (Sprint 1) and streams the structured output the
 * RackLayoutOptimizationCard renders (Sprint 2). Frame contract verified against installed
 * ai@6.0.69 (dist/index.d.ts ~L1696-1737): tool-output-available carries NO toolName, so
 * outputs are attributed via toolCallIds collected from matching tool-input-available
 * frames; type strings are exact-matched (startsWith("tool-output") would also catch
 * tool-output-error / -denied). Node fetch sends NO Origin header — immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser session-auth POSTs
 * (No-Smoke/iwo-dbos-stack#46; the wrangler.jsonc `routes` binding makes
 * `wrangler dev` present Host/Origin as `http://ebatt.ai`, defeating the
 * `http://localhost:` escape hatch — `npm run preview:local` avoids it for
 * browser-driven runs; see verify-design-studio-runtime.ts header).
 *
 * Prereqs (local preview — the primary §8.A surface):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session
 *   printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" > .dev.vars
 *   npm run preview &          # binds 8787 in this lineage (spec example says 8788)
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-rack-ai-tool-runtime.ts
 *   rm .dev.vars               # gitignored as of this sprint; never commit or echo it
 *
 * Anon fallback (deployed Worker; plan §6 Fallback B — the chat route is anon-allowed
 * with this tool deliberately in the anon tool set, SPEC §2; anon chat persists nothing):
 *   PROBE_ANON=1 BASE_URL=https://ebatt.ai npx tsx scripts/verify-rack-ai-tool-runtime.ts
 *
 * Exit 0 = all gating assertions pass; exit 1 = failure. A 503 "AI service not configured"
 * aborts as an ENVIRONMENT failure (missing ANTHROPIC_API_KEY), never as a code failure.
 */
import { FIXTURE } from "./seed-design-studio-e2e";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
const TOOL_NAME = "optimizeRackLayout";
const PROBE_ANON = process.env.PROBE_ANON === "1";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

/** P3 fast-fail: the documented workerd socket-bind hang must surface as a named error, not a hung shell. Chat budget covers an LLM turn + tool call + prose. */
const CONTRACT_TIMEOUT_MS = 30_000;
const CHAT_TIMEOUT_MS = 120_000;

/** Tool invocation is a model decision — retry only the chat turn (§8.A assertion 3). */
const MAX_CHAT_ATTEMPTS = 3;

/** The §8.A J1 chat body, verbatim from the spec. */
const CHAT_BODY = {
  messages: [{
    role: "user",
    content:
      "Call the optimizeRackLayout tool now with exactly: battery 210x175x260 mm, " +
      "25 kg, count 110; room 8 x 6 x 3 m; system voltage 110.",
  }],
} as const;

type Frame = Record<string, unknown>;
type ToolRead = { output: unknown; errorText: string | null; invoked: boolean };
type ConfigProbe = { tierCount?: unknown; reviewStatus?: unknown; scores?: { composite?: unknown } };
type ToolOutputProbe = {
  error?: unknown;
  configurationCount?: unknown;
  bestConfiguration?: (ConfigProbe & { composite?: unknown }) | null;
  alternatives?: unknown;
};

async function postChat(payload: unknown, timeoutMs: number): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE_URL}${CHAT_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(PROBE_ANON ? {} : { cookie: COOKIE }) },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { status: res.status, text: await res.text() }; // finite stream: buffer, then parse
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`POST ${CHAT_PATH}: no complete response within ${timeoutMs} ms — workerd socket-bind hang signature or network failure (plan §6 fallback ladder)`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** P1: SSE text → data frames; pair input/output frames by toolCallId; the LAST non-preliminary tool-output-available paired to the tool wins (exact type match). */
function readToolOutput(text: string, toolName: string): ToolRead {
  const frames = text
    .split("\n")
    .filter((l) => l.startsWith("data: ") && l !== "data: [DONE]")
    .map((l): Frame | null => { try { return JSON.parse(l.slice(6)) as Frame; } catch { return null; } })
    .filter((f): f is Frame => f !== null);
  const callIds = new Set(
    frames
      .filter((f) => f.type === "tool-input-available" && f.toolName === toolName)
      .map((f) => f.toolCallId)
      .filter((id): id is string => typeof id === "string"),
  );
  const paired = (f: Frame): boolean => typeof f.toolCallId === "string" && callIds.has(f.toolCallId);
  const outputs = frames.filter((f) => f.type === "tool-output-available" && f.preliminary !== true && paired(f));
  const errorFrame = frames.find((f) => f.type === "tool-output-error" && paired(f));
  const last = outputs.length > 0 ? outputs[outputs.length - 1] : undefined;
  return {
    output: last ? (last.output ?? null) : null,
    errorText: errorFrame ? String(errorFrame.errorText) : null,
    invoked: callIds.size > 0,
  };
}

function errorTypeOf(text: string): unknown {
  try { return (JSON.parse(text) as { error?: { type?: unknown } }).error?.type; } catch { return null; }
}

/** P4: the 503 no-key guard fires BEFORE the 400 validation path (chat route), so a missing ANTHROPIC_API_KEY must read as environment, never as code. */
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
  const mode = PROBE_ANON ? " (anon mode — no session cookie)" : "";
  console.log(`[§8.A] EBATT-300 ${TOOL_NAME} chat-tool runtime acceptance against ${BASE_URL}${mode}`);

  // A1 (contract, deterministic): no `messages` → 400 validation_error, never a 500.
  const malformed = await postChat({}, CONTRACT_TIMEOUT_MS);
  abortIfUnconfigured(malformed);
  check(
    "A1: body without 'messages' → 400 validation_error (never a 500)",
    malformed.status === 400 && errorTypeOf(malformed.text) === "validation_error",
    `got ${malformed.status} ${malformed.text.slice(0, 300)}`,
  );

  // A3 (LLM-dependent, ≤3 attempts per P6): an attempt yielding a parsed tool output or
  // a paired tool-output-error ends the loop; a non-2xx is a hard failure (no retry).
  let read: ToolRead = { output: null, errorText: null, invoked: false };
  let last = { status: 0, slice: "" };
  for (let attempt = 1; attempt <= MAX_CHAT_ATTEMPTS; attempt += 1) {
    const res = await postChat(CHAT_BODY, CHAT_TIMEOUT_MS);
    abortIfUnconfigured(res);
    last = { status: res.status, slice: res.text.slice(0, 300) };
    if (res.status < 200 || res.status >= 300) break;
    read = readToolOutput(res.text, TOOL_NAME);
    if (read.output !== null || read.errorText !== null) break;
    console.log(`[§8.A] attempt ${attempt}/${MAX_CHAT_ATTEMPTS}: 2xx stream but no ${TOOL_NAME} output (invoked: ${String(read.invoked)})`);
  }
  check(
    `A3.1: a chat turn yields a parsed ${TOOL_NAME} output (≤${MAX_CHAT_ATTEMPTS} attempts)`,
    read.output !== null,
    `lastStatus=${last.status}; invoked=${String(read.invoked)}; errorText=${String(read.errorText)}; body[0..300]=${last.slice}`,
  );

  const out = (read.output ?? {}) as ToolOutputProbe;
  const best = out.bestConfiguration ?? null;
  const alts = Array.isArray(out.alternatives) ? (out.alternatives as ConfigProbe[]) : [];
  const configs = best !== null ? [best, ...alts] : alts;
  const composite = Number(best?.scores?.composite);
  check(
    "A3.2: configurationCount >= 2, non-null bestConfiguration, scores.composite ∈ (0, 1]",
    typeof out.configurationCount === "number" && out.configurationCount >= 2 && best !== null && composite > 0 && composite <= 1,
    `configurationCount=${String(out.configurationCount)}; best=${best === null ? "null/absent" : "present"}; scores.composite=${String(best?.scores?.composite)}`,
  );

  const tierCounts = new Set(configs.map((c) => c.tierCount));
  check(
    "A3.3: ≥2 distinct tierCount values and non-empty reviewStatus on every configuration",
    tierCounts.size >= 2 && configs.length > 0 && configs.every((c) => typeof c.reviewStatus === "string" && c.reviewStatus.length > 0),
    `tierCounts=${JSON.stringify([...tierCounts])}; reviewStatuses=${JSON.stringify(configs.map((c) => c.reviewStatus))}`,
  );

  const hasErrorKey = typeof read.output === "object" && read.output !== null && "error" in read.output;
  check(
    "A4: no error envelope (no `error` key; no paired tool-output-error frame)",
    !hasErrorKey && read.errorText === null,
    `errorKey=${String(hasErrorKey)}; errorText=${String(read.errorText)}`,
  );

  // Non-gating F-A observation (plan P7): does the as-run bestConfiguration ALSO carry
  // a top-level `composite` (spec §4.2 intersection reading) beside scores.composite?
  const faObserved = best === null ? "n/a (bestConfiguration null/absent)" : String("composite" in best);
  console.log(`[§8.A][non-gating F-A observation] bestConfiguration top-level 'composite' present: ${faObserved}`);

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(`\n[§8.A] all ${TOOL_NAME} chat-tool runtime acceptance assertions passed.`);
}

void main().catch((err: unknown) => {
  console.error(`[§8.A] ABORTED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
