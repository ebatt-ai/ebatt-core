/**
 * EBATT-594 §8.A Runtime Acceptance (#1373): vendor-clarification settle on workerd.
 *
 *   BASE_URL=http://localhost:8788 SCHEDULED_PORT=8790 \
 *     npm run verify -- ebatt-594-clarification-settle-runtime
 *
 * Leg A, the HTTP edge, runs on the shared preview (`npx opennextjs-cloudflare preview
 * -c wrangler.dev.jsonc -- --port 8788`):
 *   RA-594a  The seed reads back: 3 project_contexts rows with their tenants, 4 unsettled
 *            threads, and the 'ethospower' tenant row.
 *   RA-594b  POST /api/v1/threads/{TA}/settle as the non-owner → 403; TA stays unsettled and
 *            PA has 0 doc_register rows.
 *   RA-594c  The same POST as the owner → 200, alreadySettled false, a docRegisterId. A 500
 *            here is the server-side render failing on workerd (the defect R1 fixes).
 *   RA-594d  D1: TA settled by the owner; the doc_register row, its one doc_versions row and
 *            its DOC_CREATED + VERSION_CREATED revision_events all carry tenant 'ebatt' and
 *            the owner.
 *   RA-594e  GET /api/v1/doc-register/{id}/download → 200 application/pdf, %PDF- … %%EOF,
 *            wire bytes == doc_versions.file_size_bytes.
 *   RA-594f  A second owner POST → 200, alreadySettled true, the same docRegisterId; PA
 *            still has exactly 1 doc_register row.
 *
 * Leg B, the cron edge, runs on its OWN `npx wrangler dev -c wrangler.dev.jsonc --port
 * $SCHEDULED_PORT --inspector-port 9239 --test-scheduled`, from the repo root, so it shares
 * .wrangler/state (local D1 + R2) with the preview and with this probe's SQLite handle:
 *   RA-594g  The instance binds (TCP connect, polled 1 s for up to 180 s; deliberately no HTTP
 *            request, which would render Next.js pages in a second instance) and
 *            GET /__scheduled?cron=30+4+*+*+* → 200.
 *   RA-594h  Within 120 s its output carries the `cron_auto_settle_clarifications` summary:
 *            failed 0, threadIds ⊇ {TB, TX, TU}.
 *   RA-594i  TB (ebatt): settled_by 'system:cron'; PB's rows carry tenant 'ebatt' and the
 *            leg-0300 owner (#1373 A1: saved under the project owner, not 'system:cron').
 *   RA-594j  TX (ethospower): settled_by 'system:cron'; PX's rows carry tenant 'ethospower'
 *            and owner XU; the doc number starts E2E-594X- (generated under that tenant).
 *   RA-594k  TU (no project_contexts row): still unsettled, no doc_register row, and an
 *            `auto_settle_tenant_unresolved` line naming it.
 * If the instance cannot spawn or bind, every remaining B leg FAILs with the last 40 output
 * lines. No leg ever skips, and leg B is never replaced by a Node-only call of the primitive:
 * the WASM that breaks on workerd loads fine in Node and would hide the defect.
 *
 * UNVERIFIED when this probe was written, then observed to hold on a local workerd preview in the
 * EBATT-594 Sprint 2 builder run (all 11 legs PASS; builder handoff seq 2), not yet on the CI
 * runner: that the second instance binds beside the 8788 preview,
 * that --inspector-port avoids the preview's inspector, that /__scheduled accepts the cron
 * string, that worker console lines reach wrangler's stdout as raw JSON, and that two workerd
 * processes share the local D1 file without SQLITE_BUSY. If leg B cannot run in CI, the spec's
 * fallback is to gate RA-594g–k behind SCHEDULED_EDGE=1 (spec §8.A, plan F6).
 *
 * Seed: delete-then-insert through scripts/lib/local-d1-sqlite.ts (via ebatt-542-local-d1's
 * runSql), so scripts/ra-run-legs.sh's one SQLITE_BUSY re-run starts clean. Consumes the
 * leg-0300 owner and non-owner sessions (scripts/seed-runtime-acceptance-e2e.ts); run that seed
 * first locally. The settle route is not a paced write route.
 *
 * What it does not prove: the Cloudflare cron trigger dispatching scheduled() on a deployed
 * Worker, and the domain → tenant branch for a non-'ebatt' session on the HTTP route
 * (localhost resolves to 'ebatt'; leg B covers two tenants on the cron).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { probeFetch } from "./lib/probe-fetch";
import { OWNER_COOKIE, NON_OWNER_COOKIE, check, failRemaining, http, report, slice } from "./lib/ebatt-547-probe";

const SCHEDULED_PORT = Number(process.env.SCHEDULED_PORT ?? "8790");
const INSPECTOR_PORT = "9239";
const CRON = "30+4+*+*+*";
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const SECONDS_PER_DAY = 86400;
const STALE_THREAD_AGE_DAYS = 30;
const STALE_MESSAGE_AGE_DAYS = 20;
const READY_TIMEOUT_MS = 180_000;
const READY_POLL_MS = 1_000;
const SUMMARY_TIMEOUT_MS = 120_000;
const SUMMARY_POLL_MS = 2_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TOTAL_LEGS = 11;

const ID = (n: string): string => `594e0000-0000-4000-8000-0000000000${n}`;
const XU = { id: ID("04"), email: "e2e-594-ethospower-owner@e2e.invalid" } as const;
const PA = ID("01");
const PB = ID("02");
const PX = ID("03");
/** A project id that is never inserted: TU's LEFT JOIN miss. */
const PU = ID("09");
const TA = ID("11");
const TB = ID("12");
const TX = ID("13");
const TU = ID("14");

const PROJECTS = [PA, PB, PX, PU].map(sqlText).join(", ");
const THREADS = [TA, TB, TX, TU].map(sqlText).join(", ");
const LEG_A = ["RA-594b", "RA-594c", "RA-594d", "RA-594e", "RA-594f"];
const LEG_B = ["RA-594g", "RA-594h", "RA-594i", "RA-594j", "RA-594k"];

type Row = Record<string, unknown>;

function seedSql(): string {
  const owner = sqlText(FIXTURE.userId);
  const pc = (id: string, tenant: string, user: string, code: string): string =>
    `(${sqlText(id)}, ${sqlText(tenant)}, ${sqlText(user)}, ${sqlText(`EBATT-594 ${code}`)}, 'battery', NULL, ${sqlText(code)}, datetime('now'), datetime('now'))`;
  const stale = `unixepoch() - ${STALE_THREAD_AGE_DAYS * SECONDS_PER_DAY}`;
  const old = `unixepoch() - ${STALE_MESSAGE_AGE_DAYS * SECONDS_PER_DAY}`;
  const thread = (id: string, project: string, createdAt: string, by: string): string =>
    `(${sqlText(id)}, ${sqlText(project)}, 'VENDOR_CLARIFICATION', ${sqlText(`RA-594 ${id.slice(-2)}`)}, ${createdAt}, ${by})`;
  const msg = (n: string, threadId: string, project: string, body: string, sentAt: string, by: string): string =>
    `(${sqlText(ID(n))}, ${sqlText(threadId)}, ${sqlText(project)}, 'INBOUND', 'EMAIL', 'party-594', ${sqlText(body)}, ${sentAt}, ${by})`;
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM revision_events WHERE project_id IN (${PROJECTS});
DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE thread_id IN (${THREADS}));
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${PROJECTS}));
DELETE FROM doc_register WHERE project_id IN (${PROJECTS});
DELETE FROM messages WHERE thread_id IN (${THREADS});
DELETE FROM threads WHERE id IN (${THREADS});
DELETE FROM project_contexts WHERE id IN (${PROJECTS});
DELETE FROM users WHERE id = ${sqlText(XU.id)};
INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('ethospower', 'ethosPower', 'ebatt.ethospower.ai', 'ethosPower.ai',
   'ethosPower.ai <reports@ethospower.ai>', 'support@ethospower.ai',
   'https://ebatt.ethospower.ai', 'ebatt.ethospower.ai', 'ethosPower.ai', 'ebatt.ethospower.ai', 1);
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlText(XU.id)}, ${sqlText(XU.email)}, 1, 'e2e.invalid', 'business',
   'Xeno', 'Owner', 'active', 'ethospower', 'user');
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
VALUES
  ${pc(PA, "ebatt", FIXTURE.userId, "E2E-594A")},
  ${pc(PB, "ebatt", FIXTURE.userId, "E2E-594B")},
  ${pc(PX, "ethospower", XU.id, "E2E-594X")};
INSERT INTO threads (id, project_id, thread_type, subject, created_at, created_by)
VALUES
  ${thread(TA, PA, "unixepoch()", owner)},
  ${thread(TB, PB, stale, owner)},
  ${thread(TX, PX, stale, sqlText(XU.id))},
  ${thread(TU, PU, stale, owner)};
INSERT INTO messages (id, thread_id, project_id, direction, channel, from_party_id, body, sent_at, created_by)
VALUES
  ${msg("21", TA, PA, "Which cable gland size?", "unixepoch()", owner)},
  ${msg("22", TA, PA, "H₂ venting per EN 50272-2?\nPlease confirm.", "unixepoch()", owner)},
  ${msg("23", TB, PB, "Stale ebatt question.", old, owner)},
  ${msg("24", TX, PX, "Stale ethospower question.", old, sqlText(XU.id))},
  ${msg("25", TU, PU, "Stale question on an unknown project.", old, owner)};
SELECT COUNT(*) AS n FROM threads WHERE id IN (${THREADS}) AND settled_at IS NULL;`.trim();
}

/** RA-594a: the seed, read back. */
function seedAndReadBack(): void {
  const unsettled = Number(runSql(seedSql())[0]?.n);
  const pcs = runSql(`SELECT id, tenant_id FROM project_contexts WHERE id IN (${PROJECTS}) ORDER BY id`);
  const tenant = runSql(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'ethospower'`)[0]?.n;
  const tenants = pcs.map((r) => `${String(r.id).slice(-2)}:${String(r.tenant_id)}`).join(",");
  check(
    "RA-594a",
    unsettled === 4 && tenants === "01:ebatt,02:ebatt,03:ethospower" && Number(tenant) === 1,
    `unsettled=${unsettled} project_contexts=${tenants} ethospower_tenant=${String(tenant)}`,
  );
}

function threadState(id: string): Row {
  return runSql(`SELECT settled_at, settled_by FROM threads WHERE id = ${sqlText(id)}`)[0] ?? {};
}

function docCount(projectId: string): number {
  return Number(runSql(`SELECT COUNT(*) AS n FROM doc_register WHERE project_id = ${sqlText(projectId)}`)[0]?.n);
}

/**
 * Null when the project's one VENDOR_CLARIFICATION document, all its versions and all its
 * revision events carry `tenant` and `user`; otherwise what differs.
 */
function attribution(projectId: string, tenant: string, user: string): string | null {
  const docs = runSql(`SELECT id, tenant_id, user_id, doc_type, current_rev FROM doc_register WHERE project_id = ${sqlText(projectId)}`);
  if (docs.length !== 1) return `doc_register rows=${docs.length}`;
  const d = docs[0];
  if (d.tenant_id !== tenant || d.user_id !== user || d.doc_type !== "VENDOR_CLARIFICATION") {
    return `doc_register=${JSON.stringify(d)}`;
  }
  const versions = runSql(`SELECT tenant_id, user_id FROM doc_versions WHERE doc_id = ${sqlText(String(d.id))}`);
  if (versions.length < 1 || versions.some((v) => v.tenant_id !== tenant || v.user_id !== user)) {
    return `doc_versions=${JSON.stringify(versions)}`;
  }
  const events = runSql(`SELECT event_type, tenant_id, actor_id FROM revision_events WHERE project_id = ${sqlText(projectId)}`);
  const types = new Set(events.map((e) => e.event_type));
  if (!types.has("DOC_CREATED") || !types.has("VERSION_CREATED") || events.some((e) => e.tenant_id !== tenant || e.actor_id !== user)) {
    return `revision_events=${JSON.stringify(events)}`;
  }
  return null;
}

async function settle(cookie: string): Promise<{ status: number; text: string; docRegisterId: string; alreadySettled: unknown }> {
  const res = await http(`/api/v1/threads/${TA}/settle`, { method: "POST", cookie });
  const r = res.body.result ?? {};
  return {
    status: res.status,
    text: res.text,
    docRegisterId: typeof r.docRegisterId === "string" ? r.docRegisterId : "",
    alreadySettled: r.alreadySettled,
  };
}

/** Leg A, RA-594b–f, on the shared preview. */
async function legA(): Promise<void> {
  const denied = await settle(NON_OWNER_COOKIE);
  const afterDeny = threadState(TA);
  check(
    "RA-594b",
    denied.status === HTTP_FORBIDDEN && afterDeny.settled_at == null && docCount(PA) === 0,
    `status=${denied.status} settled_at=${String(afterDeny.settled_at)} docs=${docCount(PA)} body=${slice(denied.text)}`,
  );

  const first = await settle(OWNER_COOKIE);
  const ok = check(
    "RA-594c",
    first.status === HTTP_OK && first.alreadySettled === false && first.docRegisterId !== "",
    `status=${first.status} body=${slice(first.text)}`,
  );
  if (!ok) {
    failRemaining(LEG_A, "RA-594c did not settle TA");
    return;
  }

  const t = threadState(TA);
  const doc = runSql(`SELECT id, current_rev FROM doc_register WHERE id = ${sqlText(first.docRegisterId)}`)[0];
  const versions = runSql(`SELECT file_size_bytes FROM doc_versions WHERE doc_id = ${sqlText(first.docRegisterId)}`);
  const attr = attribution(PA, "ebatt", FIXTURE.userId);
  check(
    "RA-594d",
    t.settled_at != null && t.settled_by === FIXTURE.userId && Number(doc?.current_rev) === 1 && versions.length === 1 && attr === null,
    `thread=${JSON.stringify(t)} doc=${JSON.stringify(doc)} versions=${versions.length} ${attr ?? ""}`,
  );

  const dl = await http(`/api/v1/doc-register/${first.docRegisterId}/download?projectId=${PA}`, { cookie: OWNER_COOKIE });
  const size = Number(versions[0]?.file_size_bytes);
  check(
    "RA-594e",
    dl.status === HTTP_OK &&
      (dl.headers.get("content-type") ?? "").startsWith("application/pdf") &&
      dl.text.startsWith("%PDF-") &&
      dl.text.trimEnd().endsWith("%%EOF") &&
      dl.bytes === size,
    `status=${dl.status} type=${dl.headers.get("content-type")} bytes=${dl.bytes} file_size_bytes=${size} head=${slice(dl.text).slice(0, 8)}`,
  );

  const second = await settle(OWNER_COOKIE);
  check(
    "RA-594f",
    second.status === HTTP_OK && second.alreadySettled === true && second.docRegisterId === first.docRegisterId && docCount(PA) === 1,
    `status=${second.status} docRegisterId=${second.docRegisterId} docs=${docCount(PA)} body=${slice(second.text)}`,
  );
}

// ---- Leg B: the cron on its own `wrangler dev --test-scheduled` ----

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** True when something accepts a TCP connection on localhost:`port`. */
function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = connect({ port, host: "127.0.0.1" });
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
  });
}

/** The child's output so far, ANSI colour codes removed. */
class OutputBuffer {
  private text = "";
  append(chunk: Buffer): void {
    this.text += chunk.toString("utf8").replace(/\u001b\[[0-9;]*m/g, "");
  }
  lines(): string[] {
    return this.text.split(/\r?\n/);
  }
  tail(): string {
    return this.lines().slice(-TAIL_LINES).join("\n");
  }
  /** The first JSON object on a line containing `"event":"<event>"`, sliced from the first `{` to the last `}`. */
  events(event: string): Row[] {
    const marker = `"event":"${event}"`;
    const out: Row[] = [];
    for (const line of this.lines()) {
      if (!line.includes(marker)) continue;
      try {
        out.push(JSON.parse(line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1)) as Row);
      } catch {
        out.push({ unparsed: line });
      }
    }
    return out;
  }
}

async function waitReady(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    if (await portOpen(SCHEDULED_PORT)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}

async function teardown(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const signal = (sig: NodeJS.Signals): void => {
    try {
      process.kill(-child.pid!, sig);
    } catch {
      // The group is already gone; nothing left to stop.
    }
  };
  signal("SIGTERM");
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) await sleep(READY_POLL_MS);
  signal("SIGKILL");
}

/** RA-594h: polls for the summary line; returns it, or null on timeout. */
async function waitSummary(buf: OutputBuffer): Promise<Row | null> {
  const deadline = Date.now() + SUMMARY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const found = buf.events("cron_auto_settle_clarifications")[0];
    if (found) return found;
    await sleep(SUMMARY_POLL_MS);
  }
  return null;
}

/** RA-594i / RA-594j: a cron-settled thread and its project's attribution. */
function checkCronSettled(leg: string, threadId: string, projectId: string, tenant: string, owner: string, docPrefix?: string): void {
  const t = threadState(threadId);
  const attr = attribution(projectId, tenant, owner);
  const docNumber = String(runSql(`SELECT doc_number FROM doc_register WHERE project_id = ${sqlText(projectId)}`)[0]?.doc_number ?? "");
  check(
    leg,
    t.settled_by === "system:cron" && t.settled_at != null && attr === null && (docPrefix === undefined || docNumber.startsWith(docPrefix)),
    `thread=${JSON.stringify(t)} doc_number=${docNumber} ${attr ?? ""}`,
  );
}

async function runScheduled(buf: OutputBuffer, child: ChildProcess): Promise<void> {
  if (!(await waitReady(child))) {
    failRemaining(LEG_B, `wrangler dev did not bind :${SCHEDULED_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode} signal=${child.signalCode}):\n${buf.tail()}`);
    return;
  }
  const res = await probeFetch(
    `http://localhost:${SCHEDULED_PORT}/__scheduled?cron=${CRON}`,
    {},
    { label: "§8.A EBATT-594 GET /__scheduled", retries: 0 },
  );
  if (!check("RA-594g", res.status === HTTP_OK, `status=${res.status} body=${slice(res.text)}\n${buf.tail()}`)) {
    failRemaining(LEG_B, "RA-594g: /__scheduled did not return 200");
    return;
  }

  const summary = await waitSummary(buf);
  const ids = Array.isArray(summary?.threadIds) ? (summary.threadIds as unknown[]) : [];
  const failures = buf.events("auto_settle_clarification_failed");
  check(
    "RA-594h",
    summary !== null && summary.failed === 0 && [TB, TX, TU].every((id) => ids.includes(id)),
    summary === null
      ? `no cron_auto_settle_clarifications line within ${SUMMARY_TIMEOUT_MS / 1000}s:\n${buf.tail()}`
      : `summary=${JSON.stringify(summary)} failures=${JSON.stringify(failures)}`,
  );

  checkCronSettled("RA-594i", TB, PB, "ebatt", FIXTURE.userId);
  checkCronSettled("RA-594j", TX, PX, "ethospower", XU.id, "E2E-594X-");

  const u = threadState(TU);
  const unresolved = buf.events("auto_settle_tenant_unresolved").some((e) => e.threadId === TU);
  check(
    "RA-594k",
    u.settled_at == null && u.settled_by == null && docCount(PU) === 0 && unresolved,
    `thread=${JSON.stringify(u)} docs=${docCount(PU)} unresolved_logged=${unresolved}`,
  );
}

/** Leg B, RA-594g–k. Spawns, drives and always tears down the second instance. */
async function legB(): Promise<void> {
  if (await portOpen(SCHEDULED_PORT)) {
    failRemaining(LEG_B, `port ${SCHEDULED_PORT} is already in use before spawn; refusing to drive a foreign process`);
    return;
  }
  const buf = new OutputBuffer();
  const args = ["wrangler", "dev", "-c", "wrangler.dev.jsonc", "--port", String(SCHEDULED_PORT), "--inspector-port", INSPECTOR_PORT, "--test-scheduled"];
  console.log(`[§8.A EBATT-594] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (c: Buffer) => buf.append(c));
  child.stderr?.on("data", (c: Buffer) => buf.append(c));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  try {
    await runScheduled(buf, child);
  } catch (err) {
    failRemaining(LEG_B, `leg B threw: ${err instanceof Error ? err.message : String(err)}\n${buf.tail()}`);
  } finally {
    await teardown(child);
  }
}

async function main(): Promise<void> {
  seedAndReadBack();
  await legA();
  await legB();
  report(TOTAL_LEGS);
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  failRemaining(["RA-594a", ...LEG_A, ...LEG_B], `probe threw: ${msg}`);
  report(TOTAL_LEGS);
});
