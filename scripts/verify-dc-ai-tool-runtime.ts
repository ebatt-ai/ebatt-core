/**
 * EBATT-307 §8.A runtime acceptance — configureDcSystem chat tool, browser-free gate.
 *
 * End-to-end proof that a real LLM chat turn on a real Workers runtime invokes the
 * configureDcSystem tool (Sprint 1) against the seeded dc_systems catalog and streams
 * the structured output the DcSystemConfigurationCard renders (Sprint 2). Harness cloned
 * from verify-rack-ai-tool-runtime.ts (frame contract verified against installed ai@6):
 * tool-output-available carries NO toolName, so outputs are attributed via toolCallIds
 * collected from matching tool-input-available frames; type strings are exact-matched
 * (startsWith("tool-output") would also catch tool-output-error / -denied). Node fetch
 * sends NO Origin header — immune to the wrangler-route Host/Origin simulation
 * that 403s in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46; the
 * wrangler.jsonc `routes` binding makes `wrangler dev` present Host/Origin as
 * `http://ebatt.ai`, defeating the `http://localhost:` escape hatch —
 * `npm run preview:local` avoids it for browser-driven runs).
 *
 * Prereqs (local preview — the primary §8.A surface):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session
 *   printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" > .dev.vars
 *   npm run preview &          # binds 8787 in this lineage (spec example says 8788)
 *   BASE_URL=http://localhost:8787 npx tsx scripts/verify-dc-ai-tool-runtime.ts
 *   rm .dev.vars               # gitignored; never commit or echo it
 *
 * Anon fallback (deployed Worker; plan F-B — the chat route is anon-allowed with this
 * tool deliberately in the anon tool set, SPEC §2; anon chat persists nothing; ALL
 * assertions run — nothing in this probe is FIXTURE-gated):
 *   PROBE_ANON=1 BASE_URL=https://ebatt.ai npx tsx scripts/verify-dc-ai-tool-runtime.ts
 *
 * Exit 0 = all gating assertions pass; exit 1 = failure. A 503 "AI service not configured"
 * aborts as an ENVIRONMENT failure (missing ANTHROPIC_API_KEY), never as a code failure.
 */
import { FIXTURE } from "./seed-design-studio-e2e";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
const TOOL_NAME = "configureDcSystem";
const PROBE_ANON = process.env.PROBE_ANON === "1";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

/** P3 fast-fail: the documented workerd socket-bind hang must surface as a named error, not a hung shell. Chat budget covers an LLM turn + tool call + prose. */
const CONTRACT_TIMEOUT_MS = 30_000;
const CHAT_TIMEOUT_MS = 120_000;

/** Tool invocation is a model decision — retry only the chat turn (§8.A assertion A3.1). */
const MAX_CHAT_ATTEMPTS = 3;

/** The §8.A chat body, verbatim from the spec (golden-derived: the exact CALCULATION_BODY the P02 probe proved yields BOTH recommendations against the seeded catalog). */
const CHAT_BODY = {
  messages: [{
    role: "user",
    content:
      "Call the configureDcSystem tool now with exactly: nominal battery voltage 108; " +
      "future growth contingency 10%; design margin 10%; battery temperature -5 C; " +
      "depth of discharge 75%; recharge rate 10%; loads: one continuous 5000 W for " +
      "300 minutes, one non-continuous 8000 W for 1 minute; landed cost currency USD; " +
      "no delivery location.",
  }],
} as const;

type Frame = Record<string, unknown>;
type ToolRead = { output: unknown; errorText: string | null; invoked: boolean };
type RecProbe = {
  priceIndicative?: unknown;
  priceOnRequest?: unknown;
  reviewStatus?: unknown;
  dataVintage?: unknown;
  estimatedLandedCost?: unknown;
  totalPrice?: unknown;
  currencyType?: unknown;
  system?: { totalPrice?: unknown; currencyType?: unknown };
};
type ToolOutputProbe = {
  error?: unknown;
  requirement?: { optimumBatteryCapacityAh?: unknown; optimumChargerContinuousRatingA?: unknown };
  recommendation?: {
    cheapest?: RecProbe | null;
    smallest?: RecProbe | null;
    options?: RecProbe[];
    candidateCount?: unknown;
    deliveryEstimated?: unknown;
  };
  skippedOriginRows?: unknown;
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
      throw new Error(`POST ${CHAT_PATH}: no complete response within ${timeoutMs} ms — workerd socket-bind hang signature or network failure (plan fallback ladder)`);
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

/** The price-bearing keys a price-on-request option must not carry (types.ts:164-172). */
const PRICE_KEYS = ["estimatedLandedCost", "totalPrice", "currencyType"] as const;

function hasNoPriceKey(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  return PRICE_KEYS.every((k) => !(k in (value as Record<string, unknown>)));
}

async function main(): Promise<void> {
  const mode = PROBE_ANON ? " (anon mode — no session cookie)" : "";
  console.log(`[§8.A] EBATT-307 ${TOOL_NAME} chat-tool runtime acceptance against ${BASE_URL}${mode}`);

  // A1 (contract, deterministic): no `messages` → 400 validation_error, never a 500.
  const malformed = await postChat({}, CONTRACT_TIMEOUT_MS);
  abortIfUnconfigured(malformed);
  check(
    "A1: body without 'messages' → 400 validation_error (never a 500)",
    malformed.status === 400 && errorTypeOf(malformed.text) === "validation_error",
    `got ${malformed.status} ${malformed.text.slice(0, 300)}`,
  );

  // A3 (LLM-dependent, ≤3 attempts): an attempt yielding a parsed tool output or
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
  const picks = [out.recommendation?.cheapest, out.recommendation?.smallest]
    .filter((r): r is RecProbe => r != null);
  const options: RecProbe[] = Array.isArray(out.recommendation?.options)
    ? out.recommendation.options
    : [];
  const served = [...picks, ...options];
  const pickShapeOk = (r: RecProbe): boolean =>
    (r.priceIndicative === true
      && typeof r.estimatedLandedCost === "number"
      && Number.isFinite(r.estimatedLandedCost))
    || (r.priceOnRequest === true && !("estimatedLandedCost" in r));
  check(
    "A3.2: at least one system served (picks or options); every pick is priced (priceIndicative === true, numeric estimatedLandedCost) or price on request (priceOnRequest === true, no estimatedLandedCost)",
    served.length > 0 && picks.every(pickShapeOk),
    `picks=${picks.length}; options=${options.length}; pickShapes=${JSON.stringify(picks.map((r) => ({
      priceIndicative: r.priceIndicative, priceOnRequest: r.priceOnRequest,
      hasCost: typeof r.estimatedLandedCost === "number",
    })))}`,
  );
  const withheld = options.filter((o) => o.priceOnRequest === true);
  check(
    "A3.3: every served system has a reviewStatus + vintage; every priceOnRequest option carries no price key at either level",
    served.every((r) => typeof r.reviewStatus === "string" && r.reviewStatus.length > 0
      && typeof r.dataVintage === "string" && /^\d{4}(-\d{4})?$/.test(r.dataVintage))
      && withheld.every((o) => hasNoPriceKey(o) && hasNoPriceKey(o.system)),
    `reviewStatuses=${JSON.stringify(served.map((r) => r.reviewStatus))}; ` +
      `vintages=${JSON.stringify(served.map((r) => r.dataVintage))}; withheld=${withheld.length}; ` +
      `withheldPriceKeys=${JSON.stringify(withheld.map((o) => ({
        option: PRICE_KEYS.filter((k) => k in o),
        system: PRICE_KEYS.filter((k) => k in (o.system ?? {})),
      })))}`,
  );
  check(
    "A3.4: requirement positive and delivery correctly absent",
    Number(out.requirement?.optimumBatteryCapacityAh) > 0
      && Number(out.requirement?.optimumChargerContinuousRatingA) > 0
      && out.recommendation?.deliveryEstimated === false,
    `optimumAh=${String(out.requirement?.optimumBatteryCapacityAh)}; chargerA=${String(out.requirement?.optimumChargerContinuousRatingA)}; deliveryEstimated=${String(out.recommendation?.deliveryEstimated)}`,
  );

  const hasErrorKey = typeof read.output === "object" && read.output !== null && "error" in read.output;
  check(
    "A4: no error envelope (no `error` key; no paired tool-output-error frame)",
    !hasErrorKey && read.errorText === null,
    `errorKey=${String(hasErrorKey)}; errorText=${String(read.errorText)}`,
  );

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
