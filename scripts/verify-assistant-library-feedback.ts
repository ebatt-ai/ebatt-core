/**
 * EBATT-958 §8.A Runtime Acceptance (W6): the empty default project is listed
 * with a derived Draft flag and a zoned UTC instant, another organisation's
 * default stays out, the feedback upsert round trip holds, and the shipped
 * ThumbFeedback renders its selected state. Browser-free, same-origin, local-D1
 * backed. No model call and no Anthropic key.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-library-feedback
 *   npx tsx scripts/verify-assistant-library-feedback.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra958 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them
 * in a finally. It refuses a non-local BASE_URL before any SQL. Every authenticated request sends
 * `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded session resolves to the
 * ebatt tenant.
 *
 *   USER_1  owner with project_access 'own' in org A and 'all' in org B, session acts in A, holds an
 *           EMPTY default in A (DEFAULT_A) plus a non-default project (PROJECT_F) with a thread
 *   USER_2  owns an empty default in org B (DEFAULT_B); migration 0032's partial unique index allows
 *           one default per (user_id, tenant_id), so this second user is required
 *
 * Legs (each prints `PASS  RA-958…` / `FAIL  RA-958…`; exit 1 on any FAIL):
 *   RA-958a  GET /api/v1/projects as USER_1 is 200 with total 2; DEFAULT_A is isDraft/isDefault true;
 *            PROJECT_F is isDraft false.
 *   RA-958b  system_voltage_v=48 flips DEFAULT_A to isDraft false; NULL flips it back to true.
 *            DRAFT_IS_EMPTY_SQL also treats any chat turn as content (operator amendment 3), so the
 *            badge clears on the first chat message too; this spec does not change that rule.
 *   RA-958c  updated_at = '2026-12-10 23:30:00' reaches the API as '2026-12-10T23:30:00Z' and
 *            new Date(updatedAt).toISOString() is the same instant.
 *   RA-958d  USER_1's org-B membership is project_access 'all', so only the acting-org scope can
 *            hide DEFAULT_B: it is absent and total stays 2.
 *   RA-958e  POST feedback {vote:1,qualifier:'great',comment:'probe note'} is 2xx; the thread read
 *            returns it; a second POST {vote:-1} replaces it and nulls qualifier and comment.
 *   RA-958f  renderToStaticMarkup of the shipped control (cosmic and legacy) shows thumb-up with
 *            aria-pressed/data-selected true and the selected ring; the down thumb is unselected;
 *            with no vote neither thumb is selected.
 *   RA-958z  cleanup leaves none of the probe's rows behind; RA-958pre records a failed preflight.
 */
import { request } from "node:http";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import ThumbFeedback from "../src/components/ai/ThumbFeedback";
import { MessageFeedbackProvider } from "../src/components/ai/MessageFeedbackContext";
import type { MessageFeedbackState } from "../src/hooks/useMessageFeedback";
import type { PublicFeedback } from "../src/lib/ai/feedback-projection";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const EBATT_HOST = "ebatt.ai";
const TENANT = "ebatt";
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const TIMEOUT_MS = 20_000;
const FUTURE = "2099-01-01T00:00:00.000Z";
const MODEL_ID = "ra958-model";
const DEFAULT_NAME = "My First Battery Project"; // mirrors DEFAULT_PROJECT_NAME (draft-project.ts)
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const ORG_A = "org_ra958_a";
const ORG_B = "org_ra958_b";
const USER_1 = "958e0000-0000-4000-8000-000000000001";
const SESSION_1 = "958e0000-0000-4000-8000-000000000002";
const USER_2 = "958e0000-0000-4000-8000-000000000003";
const DEFAULT_A = "958e0000-0000-4000-8000-000000000010";
const PROJECT_F = "958e0000-0000-4000-8000-000000000011";
const DEFAULT_B = "958e0000-0000-4000-8000-000000000012";
const THREAD = "958e0000-0000-4000-8000-000000000020";
const MSG = "958e0000-0000-4000-8000-000000000021";

const probe = createProbe("EBATT-958");
let seeded = false;

const userIds = (): string => `${sqlLit(USER_1)}, ${sqlLit(USER_2)}`;
const orgIds = (): string => `${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}`;
const projectIds = (): string =>
  [DEFAULT_A, PROJECT_F, DEFAULT_B].map(sqlLit).join(", ");
const messageIds = (): string => sqlLit(MSG);

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  try {
    const hostname = new URL(BASE_URL).hostname;
    return LOCAL_HOSTS.has(hostname)
      ? null
      : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
}

/** The local-D1 rows the probe depends on. */
function localD1Problem(): string | null {
  try {
    const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
    if (tenant.length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

interface CallOptions {
  body?: unknown;
  session?: string;
}

/** One request with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function rawCall(method: "GET" | "POST", path: string, opts: CallOptions): Promise<{ status: number; raw: string }> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "user-agent": "ebatt-ra-958-probe",
  };
  if (payload !== undefined) {
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(payload));
  }
  if (opts.session) headers.cookie = `${SESSION_COOKIE}=${opts.session}`;

  return new Promise<{ status: number; raw: string }>((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port || undefined, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, raw: Buffer.concat(chunks).toString("utf8") }),
        );
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-958 ${method} ${path}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function call(method: "GET" | "POST", path: string, opts: CallOptions = {}): Promise<HostResponse> {
  const res = await rawCall(method, path, opts);
  return { ...res, json: parseJson(res.raw) };
}

function resultOf(res: HostResponse): Record<string, unknown> {
  const result = res.json?.result;
  return typeof result === "object" && result !== null
    ? (result as Record<string, unknown>)
    : {};
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];
}

function projectsOf(res: HostResponse): Array<Record<string, unknown>> {
  return asRecords(resultOf(res).projects);
}

function readProjects(): Promise<HostResponse> {
  return call("GET", "/api/v1/projects", { session: SESSION_1 });
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM ai_message_feedback WHERE user_id IN (${userIds()});
DELETE FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id IN (${userIds()}));
DELETE FROM ai_threads WHERE user_id IN (${userIds()});
DELETE FROM project_contexts WHERE user_id IN (${userIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE user_id IN (${userIds()});
DELETE FROM users WHERE id IN (${userIds()});
DELETE FROM organisations WHERE id IN (${orgIds()});`);
}

/** Delete-then-insert the two orgs, users, session, memberships, projects, thread and message. */
function seed(): void {
  cleanup();

  const orgs = `INSERT INTO organisations (id, slug, kind, name) VALUES
  (${sqlLit(ORG_A)}, ${sqlLit(ORG_A)}, 'business', 'RA 958 Org A'),
  (${sqlLit(ORG_B)}, ${sqlLit(ORG_B)}, 'business', 'RA 958 Org B');`;

  const users = `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_1)}, 'ra958-u1@e2e.invalid', 1, 'e2e.invalid', 'business',
   'RA', '958', 'active', ${sqlLit(TENANT)}, 'user'),
  (${sqlLit(USER_2)}, 'ra958-u2@e2e.invalid', 1, 'e2e.invalid', 'business',
   'RA', '958', 'active', ${sqlLit(TENANT)}, 'user');`;

  const session = `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_1)}, ${sqlLit(USER_1)}, ${sqlLit(TENANT)}, ${sqlLit(FUTURE)},
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_A)});`;

  // USER_1 is 'own' in the acting org A, so only its own rows appear; its org-B membership is
  // 'all' so RA-958d proves the acting-org scope, not the access level, hides DEFAULT_B.
  const memberships = `INSERT INTO memberships
  (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(USER_1)}, ${sqlLit(ORG_A)}, 'owner', 'own', 1, 'operator'),
  (${sqlLit(USER_1)}, ${sqlLit(ORG_B)}, 'owner', 'all', 1, 'operator'),
  (${sqlLit(USER_2)}, ${sqlLit(ORG_B)}, 'owner', 'own', 1, 'operator');`;

  // DEFAULT_A and DEFAULT_B leave every content column at its migration default (load_profile_json
  // defaults to the empty preset), so DRAFT_IS_EMPTY_SQL holds. DEFAULT_B belongs to USER_2 because
  // migration 0032's partial unique index allows one default per (user_id, tenant_id).
  const projects = `INSERT INTO project_contexts
  (id, tenant_id, user_id, name, org_id, is_default)
VALUES
  (${sqlLit(DEFAULT_A)}, ${sqlLit(TENANT)}, ${sqlLit(USER_1)}, ${sqlLit(DEFAULT_NAME)}, ${sqlLit(ORG_A)}, 1),
  (${sqlLit(PROJECT_F)}, ${sqlLit(TENANT)}, ${sqlLit(USER_1)}, 'RA 958 feedback project', ${sqlLit(ORG_A)}, 0),
  (${sqlLit(DEFAULT_B)}, ${sqlLit(TENANT)}, ${sqlLit(USER_2)}, ${sqlLit(DEFAULT_NAME)}, ${sqlLit(ORG_B)}, 1);`;

  const thread = `INSERT INTO ai_threads
  (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
VALUES
  (${sqlLit(THREAD)}, ${sqlLit(TENANT)}, ${sqlLit(USER_1)}, ${sqlLit(PROJECT_F)},
   'active', 1, unixepoch() - 60, unixepoch() - 120);`;

  const content = sqlLit(JSON.stringify([{ type: "text", text: "RA 958 answer" }]));
  const message = `INSERT INTO ai_messages
  (id, thread_id, turn_index, role, content_json, model_id)
VALUES
  (${sqlLit(MSG)}, ${sqlLit(THREAD)}, ${sqlInt(1)}, 'assistant', ${content}, ${sqlLit(MODEL_ID)});`;

  runSqlite(`${orgs}\n${users}\n${session}\n${memberships}\n${projects}\n${thread}\n${message}`);
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["organisations", 2, `SELECT COUNT(*) AS n FROM organisations WHERE id IN (${orgIds()})`],
    ["users", 2, `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["sessions", 1, `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_1)} AND acting_org_id = ${sqlLit(ORG_A)}`],
    ["memberships", 3, `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["projects", 3, `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${projectIds()})`],
    ["threads", 1, `SELECT COUNT(*) AS n FROM ai_threads WHERE id = ${sqlLit(THREAD)}`],
    ["messages", 1, `SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${messageIds()})`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  const statements = [
    `SELECT COUNT(*) AS n FROM organisations WHERE id IN (${orgIds()})`,
    `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${projectIds()})`,
    `SELECT COUNT(*) AS n FROM ai_threads WHERE id = ${sqlLit(THREAD)}`,
    `SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${messageIds()})`,
    `SELECT COUNT(*) AS n FROM ai_message_feedback WHERE user_id IN (${userIds()})`,
  ];
  return statements.reduce((sum, sql) => sum + count(sql), 0);
}

/** Deleting in a finally must never mask the leg's own failure. */
function safeCleanup(): void {
  if (!seeded) return;
  try {
    cleanup();
    seeded = false;
  } catch (err) {
    console.error(`EBATT-958 cleanup failed: ${errorText(err)}`);
  }
}

async function listRow(id: string): Promise<Record<string, unknown> | string> {
  const res = await readProjects();
  if (res.status !== 200) {
    return `GET /api/v1/projects status ${res.status}: ${res.raw.slice(0, 200)}`;
  }
  const row = projectsOf(res).find((p) => p.id === id);
  return row ?? `project ${id} is absent from the list: ${res.raw.slice(0, 200)}`;
}

async function legList(): Promise<LegVerdict> {
  const res = await readProjects();
  if (res.status !== 200) return `GET /api/v1/projects status ${res.status}: ${res.raw.slice(0, 200)}`;
  if (resultOf(res).total !== 2) {
    return `list total ${String(resultOf(res).total)}, expected 2: ${res.raw.slice(0, 200)}`;
  }
  const rows = projectsOf(res);
  const draft = rows.find((p) => p.id === DEFAULT_A);
  if (!draft) return "DEFAULT_A is absent from the list";
  if (draft.isDraft !== true) return `DEFAULT_A isDraft ${String(draft.isDraft)}, expected true`;
  if (draft.isDefault !== true) return `DEFAULT_A isDefault ${String(draft.isDefault)}, expected true`;
  const filled = rows.find((p) => p.id === PROJECT_F);
  if (!filled) return "PROJECT_F is absent from the list";
  if (filled.isDraft !== false) return `PROJECT_F isDraft ${String(filled.isDraft)}, expected false`;
  return null;
}

/**
 * The flag is derived from content, not latched. DRAFT_IS_EMPTY_SQL also counts any chat turn as
 * content (operator amendment 3), so the badge clears on the first chat message too; the rail here
 * exercises the sizing column, and this spec does not change that rule.
 */
async function legDerivedFlag(): Promise<LegVerdict> {
  runSqlite(`UPDATE project_contexts SET system_voltage_v = ${sqlInt(48)} WHERE id = ${sqlLit(DEFAULT_A)}`);
  const filled = await listRow(DEFAULT_A);
  if (typeof filled === "string") return filled;
  if (filled.isDraft !== false) return `isDraft ${String(filled.isDraft)} after system_voltage_v=48, expected false`;

  runSqlite(`UPDATE project_contexts SET system_voltage_v = NULL WHERE id = ${sqlLit(DEFAULT_A)}`);
  const emptied = await listRow(DEFAULT_A);
  if (typeof emptied === "string") return emptied;
  if (emptied.isDraft !== true) return `isDraft ${String(emptied.isDraft)} after system_voltage_v=NULL, expected true`;
  return null;
}

async function legZonedTimestamp(): Promise<LegVerdict> {
  runSqlite(
    `UPDATE project_contexts SET updated_at = ${sqlLit("2026-12-10 23:30:00")} WHERE id = ${sqlLit(DEFAULT_A)}`,
  );
  const row = await listRow(DEFAULT_A);
  if (typeof row === "string") return row;
  if (row.updatedAt !== "2026-12-10T23:30:00Z") {
    return `updatedAt ${JSON.stringify(row.updatedAt)}, expected "2026-12-10T23:30:00Z"`;
  }
  const iso = new Date(String(row.updatedAt)).toISOString();
  if (iso !== "2026-12-10T23:30:00.000Z") {
    return `new Date(updatedAt).toISOString() ${iso}, expected "2026-12-10T23:30:00.000Z"`;
  }
  return null;
}

async function legOrgScope(): Promise<LegVerdict> {
  const membership = runSqlite(
    `SELECT project_access FROM memberships WHERE user_id = ${sqlLit(USER_1)} AND org_id = ${sqlLit(ORG_B)}`,
  );
  if (membership.length !== 1 || membership[0].project_access !== "all") {
    return `USER_1's org-B access ${JSON.stringify(membership[0]?.project_access)}, expected "all"`;
  }
  const res = await readProjects();
  if (res.status !== 200) return `GET /api/v1/projects status ${res.status}: ${res.raw.slice(0, 200)}`;
  const rows = projectsOf(res);
  if (rows.some((p) => p.id === DEFAULT_B)) return "DEFAULT_B from org B leaked into the org-A list";
  if (resultOf(res).total !== 2) return `list total ${String(resultOf(res).total)}, expected 2`;
  return null;
}

async function feedbackRead(): Promise<Array<Record<string, unknown>>> {
  const res = await call("GET", `/api/v1/ai/threads/${encodeURIComponent(THREAD)}/feedback`, {
    session: SESSION_1,
  });
  if (res.status !== 200) throw new Error(`GET thread feedback status ${res.status}: ${res.raw.slice(0, 200)}`);
  return asRecords(resultOf(res).feedback).filter((f) => f.messageId === MSG);
}

async function legFeedbackRoundTrip(): Promise<LegVerdict> {
  const first = await call("POST", `/api/v1/ai/messages/${encodeURIComponent(MSG)}/feedback`, {
    session: SESSION_1,
    body: { vote: 1, qualifier: "great", comment: "probe note" },
  });
  if (first.status < 200 || first.status >= 300) {
    return `first POST feedback status ${first.status}: ${first.raw.slice(0, 200)}`;
  }
  const rows = await feedbackRead();
  if (rows.length !== 1) return `thread feedback has ${rows.length} entries for ${MSG}, expected 1`;
  const hit = rows[0];
  if (hit.vote !== 1 || hit.qualifier !== "great" || hit.comment !== "probe note") {
    return `thread feedback ${JSON.stringify(hit)}, expected vote 1 / great / "probe note"`;
  }

  const second = await call("POST", `/api/v1/ai/messages/${encodeURIComponent(MSG)}/feedback`, {
    session: SESSION_1,
    body: { vote: -1 },
  });
  if (second.status < 200 || second.status >= 300) {
    return `second POST feedback status ${second.status}: ${second.raw.slice(0, 200)}`;
  }
  const replaced = await feedbackRead();
  if (replaced.length !== 1) return `thread feedback has ${replaced.length} entries after the re-vote, expected 1`;
  const row = replaced[0];
  if (row.vote !== -1) return `re-vote vote ${String(row.vote)}, expected -1`;
  if (row.qualifier !== null) return `re-vote qualifier ${JSON.stringify(row.qualifier)}, expected null`;
  if (row.comment !== null) return `re-vote comment ${JSON.stringify(row.comment)}, expected null`;
  return null;
}

function feedbackValue(vote: 1 | -1 | null): MessageFeedbackState {
  return {
    byMessageId:
      vote === null
        ? {}
        : {
            [MSG]: {
              messageId: MSG,
              vote,
              qualifier: null,
              comment: null,
              createdAt: 0,
              updatedAt: 0,
            } satisfies PublicFeedback,
          },
    pending: new Set<string>(),
    enabled: true,
    submitVote: async () => true,
    retractVote: async () => {},
  };
}

/** Renders the shipped control to static markup (the probe is `.ts`, so no JSX). */
function renderThumbs(ui: "cosmic" | "legacy", vote: 1 | -1 | null): string {
  const Thumb = ThumbFeedback as unknown as ComponentType<{ serverMessageId: string; ui: string }>;
  return renderToStaticMarkup(
    createElement(MessageFeedbackProvider, {
      value: feedbackValue(vote),
      children: createElement(Thumb, { serverMessageId: MSG, ui }),
    }),
  );
}

/** The opening tag of the button carrying `testid`, or null when it is absent. */
function buttonTag(html: string, testid: string): string | null {
  const match = new RegExp(`<button[^>]*data-testid="${testid}"[^>]*>`).exec(html);
  return match ? match[0] : null;
}

async function legRenderedThumb(): Promise<LegVerdict> {
  for (const ui of ["cosmic", "legacy"] as const) {
    const ring = ui === "cosmic" ? "ring-rim" : "ring-cyan-400";
    const up = buttonTag(renderThumbs(ui, 1), "thumb-up");
    const down = buttonTag(renderThumbs(ui, 1), "thumb-down");
    if (!up) return `${ui}: thumb-up is absent with a vote`;
    if (!down) return `${ui}: thumb-down is absent with a vote`;
    if (!up.includes('aria-pressed="true"')) return `${ui}: thumb-up lacks aria-pressed=true: ${up}`;
    if (!up.includes('data-selected="true"')) return `${ui}: thumb-up lacks data-selected=true: ${up}`;
    if (!up.includes(ring)) return `${ui}: thumb-up lacks ${ring}: ${up}`;
    if (!down.includes('aria-pressed="false"')) return `${ui}: thumb-down lacks aria-pressed=false: ${down}`;
    if (!down.includes('data-selected="false"')) return `${ui}: thumb-down lacks data-selected=false: ${down}`;

    const emptyUp = buttonTag(renderThumbs(ui, null), "thumb-up");
    const emptyDown = buttonTag(renderThumbs(ui, null), "thumb-down");
    if (!emptyUp || !emptyDown) return `${ui}: a thumb is absent with no vote`;
    if (emptyUp.includes('data-selected="true"') || emptyDown.includes('data-selected="true"')) {
      return `${ui}: a thumb is selected with no vote`;
    }
    if (emptyUp.includes(ring) || emptyDown.includes(ring)) {
      return `${ui}: a thumb carries the selected class with no vote`;
    }
  }
  return null;
}

async function seedOnly(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("958seed", host);
    probe.finish();
    return;
  }
  const pre = localD1Problem();
  if (pre) {
    probe.fail("958seed", pre);
    probe.finish();
    return;
  }
  try {
    seed();
    seeded = true;
    readBack();
    probe.pass("958seed", "seeded 2 orgs, 2 users, 1 session, 3 memberships, 3 projects, 1 thread, 1 message");
  } catch (err) {
    probe.fail("958seed", errorText(err));
  } finally {
    safeCleanup();
  }
  const leftover = leftoverRows();
  probe.check("958z", leftover === 0, `${leftover} of the probe's rows remain`);
  probe.finish();
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    await seedOnly();
    return;
  }

  const host = localHostProblem();
  if (host) {
    probe.fail("958pre", host);
    probe.finish();
    return;
  }

  let problem = localD1Problem();
  if (!problem) {
    // Prove the guarded route set is reachable: a credential-free GET answers 401.
    // This one request needs no Host override, so it goes through the bounded helper.
    try {
      const anon = await probeFetch(
        `${BASE_URL}/api/v1/projects`,
        { method: "GET" },
        { retries: 0, label: "EBATT-958 preflight (hostless)" },
      );
      if (anon.status !== 401) {
        problem = `GET /api/v1/projects without credentials answered ${anon.status}, expected 401 — is the preview running?`;
      }
    } catch (err) {
      problem = `preview unreachable: ${errorText(err)}`;
    }
  }
  if (problem) {
    probe.fail("958pre", problem);
    probe.finish();
    return;
  }

  const seededOk = await probe.leg("958seed", async () => {
    seed();
    seeded = true;
    readBack();
    return null;
  });
  if (!seededOk) {
    safeCleanup();
    probe.finish();
    return;
  }

  try {
    await probe.leg("958a", legList);
    await probe.leg("958b", legDerivedFlag);
    await probe.leg("958c", legZonedTimestamp);
    await probe.leg("958d", legOrgScope);
    await probe.leg("958e", legFeedbackRoundTrip);
    await probe.leg("958f", legRenderedThumb);
    await probe.leg("958z", async () => {
      cleanup();
      seeded = false;
      const leftover = leftoverRows();
      return leftover === 0 ? null : `${leftover} of the probe's rows remain`;
    });
  } finally {
    safeCleanup();
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-958 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
