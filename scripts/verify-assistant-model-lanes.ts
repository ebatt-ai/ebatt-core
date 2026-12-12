/**
 * EBATT-928 §8.A Runtime Acceptance — the assistant model lanes' operator config route.
 * Browser-free, same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-model-lanes
 *   npx tsx scripts/verify-assistant-model-lanes.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra928 fixtures through scripts/lib/local-d1-sqlite.ts and deletes
 * them in a finally, gated on the seed having succeeded. It refuses a non-local BASE_URL before
 * any SQL. Every request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the
 * seeded session resolves to the ebatt tenant.
 *
 *   OP_ADMIN     role admin, org_ebatt member  → operator staff
 *   NONOP_ADMIN  role admin, no membership     → not operator staff
 *   PLAIN_USER   role user,  org_ebatt member  → operator membership, below the role floor
 *
 * Legs (each prints `PASS  RA-5000x` / `FAIL  RA-5000x`; exit 1 on any FAIL):
 *   RA-5000a  GET model-config as OP_ADMIN → 200 with all four lanes' exact ids/options.
 *   RA-5000b  GET as NONOP_ADMIN → 403, operator-only message, no lanes.
 *   RA-5000c  GET as PLAIN_USER → 403 from the role floor, no lanes.
 *   RA-5000d  GET with no cookie → 401 authentication_error.
 *
 * Production legs (EBATT-949, deploy-time only; never in CI):
 *
 *   npx wrangler tail --format json > /tmp/ebatt-949-tail.log     # in a second shell
 *   BASE_URL=https://ebatt.ai PREVIEW_LOG=/tmp/ebatt-949-tail.log \
 *     npx tsx scripts/verify-assistant-model-lanes.ts --leg-b
 *
 *   RA-5000e  anonymous "hello" → 200, non-empty text, usage line names claude-opus-5-5
 *             for both `model` and `responseModelId`, no AI SDK Warning, no refusal line.
 *   RA-5000f  the identical turn again → 200, usage line has cacheReadTokens > 0,
 *             same warning/refusal checks. Elapsed/token figures are printed, not gated.
 *
 * With --leg-b the local-host guard, local-D1 preflight, seed and cleanup are skipped;
 * an unreadable PREVIEW_LOG is a FAIL, never a skip.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { parseTailEvents } from "./lib/tail-events";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const LEG_B = process.argv.includes("--leg-b");
const PREVIEW_LOG = process.env.PREVIEW_LOG ?? "/tmp/preview.log";
/** The EBATT-477 leg-B bound: a chat turn is not bounded by the 20 s probe default. */
const LEG_B_TIMEOUT_MS = 120_000;
/** How long to keep polling the tail for the turn's usage line (tail delivery lags). */
const LEG_B_LOG_WAIT_MS = 20_000;
const LEG_B_POLL_MS = 500;
const CHAT_PATH = "/api/v1/ai/chat";
const CHAT_BODY = JSON.stringify({ messages: [{ role: "user", content: "hello" }] });
const LEG_B_MODEL = "claude-opus-5-5";
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const PATH = "/api/v1/admin/ai/model-config";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
/** Source: src/lib/api/authorization.ts OPERATOR_ONLY_ERROR. Hard-coded because importing that
 *  module pulls auth-middleware → `server-only` into tsx. */
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-928");
let seeded = false;

interface Fixture {
  readonly id: string;
  readonly email: string;
  readonly role: "user" | "admin";
  readonly sessionId: string;
}

const OP_ADMIN: Fixture = {
  id: "ra928-op-admin",
  email: "ra928-op-admin@e2e.invalid",
  role: "admin",
  sessionId: "ra928-op-session",
};
const NONOP_ADMIN: Fixture = {
  id: "ra928-nonop-admin",
  email: "ra928-nonop-admin@e2e.invalid",
  role: "admin",
  sessionId: "ra928-nonop-session",
};
const PLAIN_USER: Fixture = {
  id: "ra928-plain-user",
  email: "ra928-plain-user@e2e.invalid",
  role: "user",
  sessionId: "ra928-plain-session",
};
const FIXTURES = [OP_ADMIN, NONOP_ADMIN, PLAIN_USER];
/** Two `org_ebatt` rows (plan correction S1): OP_ADMIN (staff) and PLAIN_USER (role floor). */
const OPERATOR_MEMBERS: ReadonlyArray<Fixture> = [OP_ADMIN, PLAIN_USER];

/** The exact §4.4 lane report today's tree must return. Any drift is a FAIL. */
const EXPECTED_LANES = {
  "assistant-chat": {
    modelId: "claude-opus-5-5",
    options: { thinking: { type: "adaptive" }, effort: "medium", fallbacks: "default" },
  },
  "assistant-fast": {
    modelId: "claude-haiku-5-5",
    options: { thinking: { type: "adaptive" }, effort: "high" },
  },
  "assistant-utility": { modelId: "claude-sonnet-5", options: null },
  interviewer: {
    modelId: "claude-sonnet-5",
    options: { structuredOutputMode: "outputFormat", thinking: { type: "disabled" } },
  },
};
const LANE_ORDER = ["assistant-chat", "assistant-fast", "assistant-utility", "interviewer"];

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

/** The local-D1 rows the probe depends on; then, unless seed-only, the preview answers 401. */
async function preflightProblem(): Promise<string | null> {
  try {
    const tenant = runSqlite(
      `SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`,
    );
    if (tenant.length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    const operatorOrg = runSqlite(
      `SELECT id FROM organisations WHERE id = ${sqlLit("org_ebatt")} AND kind = ${sqlLit("operator")}`,
    );
    if (operatorOrg.length !== 1) {
      return "local D1 has no operator organisation org_ebatt — run the local migrations first";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (SEED_ONLY) return null;
  const res = await probeFetch(`${BASE_URL}${PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-928 preview reachability (hostless)" });
  if (res.status !== 401) {
    return `GET ${BASE_URL}${PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
  }
  return null;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`${FIXTURES.map((f) => `DELETE FROM memberships WHERE user_id = ${sqlLit(f.id)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM user_sessions WHERE id = ${sqlLit(f.sessionId)};`).join("\n")}
${FIXTURES.map((f) => `DELETE FROM users WHERE id = ${sqlLit(f.id)};`).join("\n")}`);
}

/** Delete-then-insert the three users, three sessions and two operator memberships. */
function seed(): void {
  cleanup();
  const users = FIXTURES.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(f.id)}, ${sqlLit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '928', 'active', ${sqlLit("ebatt")}, ${sqlLit(f.role)});`).join("\n");
  const sessions = FIXTURES.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(f.sessionId)}, ${sqlLit(f.id)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);`).join("\n");
  const memberships = OPERATOR_MEMBERS.map((f) => `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES (${sqlLit(f.id)}, ${sqlLit("org_ebatt")}, ${sqlLit(f.role === "admin" ? "admin" : "member")}, ${sqlLit("operator")});`).join("\n");
  runSqlite(`${users}\n${sessions}\n${memberships}`);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const ids = FIXTURES.map((f) => sqlLit(f.id)).join(", ");
  const users = runSqlite(`SELECT id, role FROM users WHERE id IN (${ids}) ORDER BY id`);
  if (users.length !== 3) {
    throw new Error(`seeded users read back ${users.length}, expected 3`);
  }
  const members = runSqlite(
    `SELECT user_id FROM memberships WHERE org_id = ${sqlLit("org_ebatt")} AND user_id IN (${ids}) ORDER BY user_id`,
  );
  const expected = [OP_ADMIN.id, PLAIN_USER.id].sort();
  const got = members.map((row) => String(row.user_id));
  if (got.join(",") !== expected.join(",")) {
    throw new Error(`operator memberships read back [${got.join(", ")}], expected [${expected.join(", ")}]`);
  }
  const sessions = runSqlite(
    `SELECT id FROM user_sessions WHERE id IN (${FIXTURES.map((f) => sqlLit(f.sessionId)).join(", ")})`,
  );
  if (sessions.length !== 3) {
    throw new Error(`seeded sessions read back ${sessions.length}, expected 3`);
  }
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A GET with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(cookie?: string): Promise<HostResponse> {
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "user-agent": "ebatt-ra-928-probe",
  };
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path: PATH, method: "GET", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? HTTP_UNKNOWN, raw, json: parseJson(raw) });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-928 GET ${PATH} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.end();
  });
}

function errorBody(res: HostResponse): Record<string, unknown> {
  return (res.json?.error ?? {}) as Record<string, unknown>;
}

async function legA(): Promise<LegVerdict> {
  const res = await call(OP_ADMIN.sessionId);
  if (res.status !== 200) return `GET as OP_ADMIN status ${res.status}: ${res.raw.slice(0, 200)}`;
  if (res.json?.success !== true) return "response success is not true";
  const lanes = (res.json?.result as Record<string, unknown> | undefined)?.lanes;
  if (lanes === null || typeof lanes !== "object") return "response has no result.lanes object";
  const order = Object.keys(lanes as Record<string, unknown>);
  if (order.join(",") !== LANE_ORDER.join(",")) return `lane order [${order.join(", ")}]`;
  const actual = JSON.stringify(lanes);
  const expected = JSON.stringify(EXPECTED_LANES);
  if (actual !== expected) return `lanes ${actual}`;
  return null;
}

async function legB(): Promise<LegVerdict> {
  const res = await call(NONOP_ADMIN.sessionId);
  const err = errorBody(res);
  if (res.status !== 403) return `GET as NONOP_ADMIN status ${res.status}`;
  if (err.type !== "authorization_error") return `error.type ${String(err.type)}`;
  if (err.message !== OPERATOR_ONLY_MESSAGE) return `error.message ${JSON.stringify(err.message)}`;
  if (res.raw.includes('"lanes"')) return "refusal body contains lanes";
  return null;
}

async function legC(): Promise<LegVerdict> {
  const res = await call(PLAIN_USER.sessionId);
  const err = errorBody(res);
  if (res.status !== 403) return `GET as PLAIN_USER status ${res.status}`;
  if (err.type !== "authorization_error") return `error.type ${String(err.type)}`;
  if (typeof err.message !== "string" || !err.message.includes("requires admin role")) {
    return `error.message ${JSON.stringify(err.message)}`;
  }
  if (res.raw.includes('"lanes"')) return "refusal body contains lanes";
  return null;
}

async function legD(): Promise<LegVerdict> {
  const res = await call();
  const err = errorBody(res);
  if (res.status !== 401) return `GET with no cookie status ${res.status}`;
  if (err.type !== "authentication_error") return `error.type ${String(err.type)}`;
  return null;
}


/**
 * Each `wrangler tail --format json` event as the strings in its
 * `logs[].message[]`. Wrangler pretty-prints each event
 * (`JSON.stringify(data, null, 4)`), so `parseTailEvents` reads the stream as
 * concatenated JSON values rather than one event per line; the envelope escapes
 * the message's quotes, so a raw-text search cannot find a JSON log line.
 */
function tailEvents(): string[][] {
  return parseTailEvents(readFileSync(PREVIEW_LOG, "utf8"));
}

/** The PREVIEW_LOG problem, or null when it is readable. */
function previewLogProblem(): string | null {
  try {
    readFileSync(PREVIEW_LOG, "utf8");
    return null;
  } catch (err) {
    return `PREVIEW_LOG ${JSON.stringify(PREVIEW_LOG)} is unreadable: ${errorText(err)}`;
  }
}

function parseLogJson(message: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(message);
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface TurnEvidence {
  segment: string[];
  usage: Record<string, unknown>;
}

function usageIn(messages: string[], requestId: string): Record<string, unknown> | null {
  for (const message of messages) {
    const parsed = parseLogJson(message);
    if (parsed?.event === "ai_chat_usage" && parsed.requestId === requestId) return parsed;
  }
  return null;
}

function routedAt(messages: string[], requestId: string): boolean {
  return messages.some((message) => {
    const parsed = parseLogJson(message);
    return parsed?.event === "ai_model_routed" && parsed.requestId === requestId;
  });
}

/**
 * Polls the tail until the turn's `ai_chat_usage` line appears, then returns the
 * turn's segment: the messages of every tail event that carries its request id
 * (the `ai_model_routed` and `ai_chat_usage` events). Wrangler emits one event
 * per invocation and that event carries all of the invocation's `console.log`
 * lines, so the same event holds the usage line and any AI SDK warning; events
 * in between that carry another invocation's id are excluded so a concurrent
 * warning cannot false-FAIL the leg (§18 amendment 3).
 */
async function waitForTurn(requestId: string): Promise<TurnEvidence | null> {
  const deadline = Date.now() + LEG_B_LOG_WAIT_MS;
  for (;;) {
    const events = tailEvents();
    for (let index = 0; index < events.length; index += 1) {
      const usage = usageIn(events[index], requestId);
      if (!usage) continue;
      const selected: number[] = [];
      for (let cursor = index; cursor >= 0; cursor -= 1) {
        const messages = events[cursor];
        if (routedAt(messages, requestId) || messages.some((m) => m.includes(requestId))) {
          selected.unshift(cursor);
        }
      }
      if (!selected.includes(index)) selected.push(index);
      return { segment: selected.flatMap((cursor) => events[cursor]), usage };
    }
    if (Date.now() >= deadline) return null;
    await sleep(LEG_B_POLL_MS);
  }
}

/** Non-empty `delta` payloads of the UI message stream (wire field: `delta`). */
function textDeltas(body: string): string[] {
  const deltas: string[] = [];
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice("data:".length).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const chunk: unknown = JSON.parse(payload);
      if (chunk === null || typeof chunk !== "object") continue;
      const { type, delta } = chunk as { type?: unknown; delta?: unknown };
      if (type === "text-delta" && typeof delta === "string") deltas.push(delta);
    } catch {
      continue;
    }
  }
  return deltas;
}

/** The warning/refusal check shared by B1 and B2 (§18 amendment 4). */
function turnLogProblem(segment: string[], requestId: string): string | null {
  for (const message of segment) {
    if (message.includes("AI SDK Warning (")) {
      return `turn log contains an AI SDK warning: ${message.slice(0, 200)}`;
    }
    const parsed = parseLogJson(message);
    if (parsed?.event === "ai_chat_refusal" && parsed.requestId === requestId) {
      return "turn log contains an ai_chat_refusal line";
    }
  }
  return null;
}

interface ChatTurn {
  requestId: string;
  body: string;
  elapsedMs: number;
}

/** One anonymous production turn. A 503 `AI service not configured` is a FAIL, not a skip. */
async function sendChatTurn(label: string): Promise<ChatTurn> {
  const started = Date.now();
  const res = await probeFetch(`${BASE_URL}${CHAT_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: CHAT_BODY,
  }, { timeoutMs: LEG_B_TIMEOUT_MS, retries: 0, label });
  const elapsedMs = Date.now() - started;
  if (res.status === 503 && res.text.includes("AI service not configured")) {
    throw new Error(`POST ${CHAT_PATH} answered 503 AI service not configured`);
  }
  if (res.status !== 200) {
    throw new Error(`POST ${CHAT_PATH} status ${res.status}: ${res.text.slice(0, 200)}`);
  }
  if (!textDeltas(res.text).some((delta) => delta.trim().length > 0)) {
    throw new Error("UI stream has no non-empty text delta");
  }
  const requestId = res.headers.get("x-request-id");
  if (!requestId) throw new Error("response has no X-Request-Id header");
  return { requestId, body: res.text, elapsedMs };
}

function printTurn(leg: string, turn: ChatTurn, usage: Record<string, unknown>): void {
  console.log(
    `RA-5000${leg} turn: elapsedMs=${turn.elapsedMs} ` +
      `outputTokens=${String(usage.outputTokens)} ` +
      `cacheReadTokens=${String(usage.cacheReadTokens)} ` +
      `model=${String(usage.model)} responseModelId=${String(usage.responseModelId)}`,
  );
}

async function legB1(): Promise<LegVerdict> {
  const turn = await sendChatTurn("EBATT-949 leg B1 (anonymous hello)");
  const evidence = await waitForTurn(turn.requestId);
  if (!evidence) return `no ai_chat_usage line for requestId ${turn.requestId} within ${LEG_B_LOG_WAIT_MS} ms`;
  const logProblem = turnLogProblem(evidence.segment, turn.requestId);
  if (logProblem) return logProblem;
  if (evidence.usage.model !== LEG_B_MODEL) {
    return `ai_chat_usage model ${JSON.stringify(evidence.usage.model)}, expected ${LEG_B_MODEL}`;
  }
  if (evidence.usage.responseModelId !== LEG_B_MODEL) {
    return `ai_chat_usage responseModelId ${JSON.stringify(evidence.usage.responseModelId)}, expected ${LEG_B_MODEL}`;
  }
  printTurn("e", turn, evidence.usage);
  return null;
}

async function legB2(): Promise<LegVerdict> {
  const turn = await sendChatTurn("EBATT-949 leg B2 (identical second turn)");
  const evidence = await waitForTurn(turn.requestId);
  if (!evidence) return `no ai_chat_usage line for requestId ${turn.requestId} within ${LEG_B_LOG_WAIT_MS} ms`;
  const logProblem = turnLogProblem(evidence.segment, turn.requestId);
  if (logProblem) return logProblem;
  const cacheRead = evidence.usage.cacheReadTokens;
  if (typeof cacheRead !== "number" || cacheRead <= 0) {
    return `ai_chat_usage cacheReadTokens ${JSON.stringify(cacheRead)}, expected > 0`;
  }
  printTurn("f", turn, evidence.usage);
  return null;
}

async function runLegB(): Promise<void> {
  const problem = previewLogProblem();
  if (problem) {
    probe.fail("5000-pre", problem);
    probe.finish();
    return;
  }
  await probe.leg("5000e", legB1);
  await probe.leg("5000f", legB2);
  probe.finish();
}

async function main(): Promise<void> {
  if (LEG_B) {
    await runLegB();
    return;
  }

  const host = localHostProblem();
  if (host) {
    probe.fail("5000-pre", host);
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    const problem = await preflightProblem();
    if (problem) {
      probe.fail("5000-seed", problem);
      probe.finish();
      return;
    }
    try {
      seed();
      seeded = true;
      readBack();
      probe.pass("5000-seed", "seeded 3 users, 3 sessions, 2 operator memberships");
    } catch (err) {
      probe.fail("5000-seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
        } catch (err) {
          console.error(`EBATT-928 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    probe.finish();
    return;
  }

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("5000-pre", problem);
    probe.finish();
    return;
  }

  try {
    seed();
    seeded = true;
    await probe.leg("5000a", legA);
    await probe.leg("5000b", legB);
    await probe.leg("5000c", legC);
    await probe.leg("5000d", legD);
    console.log("RA-5000e/f not run: --leg-b not requested (leg A only; CI)");
  } finally {
    if (seeded) {
      try {
        cleanup();
      } catch (err) {
        console.error(`EBATT-928 cleanup failed: ${errorText(err)}`);
      }
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-928 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
