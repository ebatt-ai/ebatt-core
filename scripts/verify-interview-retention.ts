/**
 * EBATT-846 §8.A Runtime Acceptance: the 03:00 cron runs the 36-month interview retention sweep
 * and the global `delete_pending` artefact retry on a real Workers preview.
 *
 * Run against a built tree (the probe spawns its OWN `wrangler dev --test-scheduled`, so the
 * 8788 preview is not needed; the CI job runs one anyway):
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   BASE_URL=http://localhost:8788 SCHEDULED_PORT=8791 npm run verify -- interview-retention
 *
 * Legs (`PASS  RA-846a`–`h`; `probe.finish()` owns the exit status, RA-846i):
 *   RA-846a  The seed reads back: an expired closed cohort, an active invitation respondent, one
 *            response/consent/stored artefact, and a separate withdrawn respondent in an open
 *            cohort with one `delete_pending` artefact.
 *   RA-846b  `GET /__scheduled?cron=0+3+*+*+*` on the second instance answers 200.
 *   RA-846c  Within one 120 s window the output carries `cron_interview_retention` (withdrawn >= 1)
 *            and `cron_interview_pending_artefacts` (deleted >= 1), neither leaking an address,
 *            fixture id or R2 key.
 *   RA-846d  The expired respondent's answers, messages, reviews, verdicts, responses, consents
 *            and artefact rows are all gone.
 *   RA-846e  The expired respondent is `withdrawn` with identity NULL, and its invitation is
 *            `withdrawn` with contact NULL.
 *   RA-846f  The separate `delete_pending` artefact is `deleted`.
 *   RA-846g  A second invocation answers 200, both sweeps report `scanned: 0`, the counts stay 0
 *            and the pending artefact stays `deleted`.
 *   RA-846h  Cleanup leaves no fixture row.
 *
 * PROBE_SEED_ONLY=1 runs cleanup + seed + read-back + cleanup and prints `EBATT-846 seed ok`, so the
 * builder can check the fixture against migrated local D1 without a preview.
 *
 * Does NOT prove: remote D1/R2 behaviour, a real R2 delete refusal, the Cloudflare cron trigger in
 * production, or the 100 ms response SLO. No R2 object is created: a missing key is an accepted
 * delete (deleteArtefactObjects), and the row transition is the effect. The probe seeds and cleans
 * only its own `ra846-` ids and calls no authenticated route.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit, sqlInt } from "./lib/probe-sql";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../src/lib/interviews/content/consent-texts";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788"; // log line only; never fetched
const SCHEDULED_PORT = Number(process.env.SCHEDULED_PORT ?? "8791");
const INSPECTOR_PORT = "9240";
const CRON = "0+3+*+*+*";
const READY_TIMEOUT_MS = 180_000;
const SUMMARY_TIMEOUT_MS = 120_000;
const READY_POLL_MS = 1_000;
const SUMMARY_POLL_MS = 2_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const probe = createProbe("EBATT-846");

const COHORT_EXPIRED = "icoh_846raexp";
const COHORT_OPEN = "icoh_846raopen";
const INVITATION_EXPIRED = "iinv_846raexp";
const RESPONDENT_EXPIRED = "irp_846raexp";
const RESPONDENT_PENDING = "irp_846rapnd";
const RESPONSE_EXPIRED = "irs_846raexp";
const ARTEFACT_STORED = "ifa_846rastore";
const ARTEFACT_PENDING = "ifa_846rapend";
const ANSWER_EXPIRED = "ira_846raans";
const MESSAGE_EXPIRED = "irm_846ramsg";
const REVIEW_EXPIRED = "irv_846rarev";
const VERDICT_EXPIRED = "ivd_846raver";
const CONSENT_EXPIRED = "ics_846racon";
const FIXTURE_EMAIL = "ra846-expired@e2e.invalid";
const PENDING_EMAIL = "ra846-pending@e2e.invalid";
const SHA256 = "a".repeat(64);

const LEG_B_AND_UP = ["846b", "846c", "846d", "846e", "846f", "846g"];
const LEG_C_AND_UP = ["846c", "846d", "846e", "846f", "846g"];

type Row = Record<string, unknown>;

const respondentIds = (): string =>
  `${sqlLit(RESPONDENT_EXPIRED)}, ${sqlLit(RESPONDENT_PENDING)}`;

/** Deletes every row this probe seeded, in FK order. Safe to run before a seed and after a run. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_artefacts WHERE respondent_id IN (${respondentIds()});
DELETE FROM interview_answers WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}));
DELETE FROM interview_messages WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}));
DELETE FROM interview_reviews WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}));
DELETE FROM interview_verdicts WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}));
DELETE FROM interview_responses WHERE respondent_id IN (${respondentIds()});
DELETE FROM interview_consents WHERE respondent_id IN (${respondentIds()});
DELETE FROM interview_respondents WHERE id IN (${respondentIds()});
DELETE FROM interview_invitations WHERE id = ${sqlLit(INVITATION_EXPIRED)} OR email IN (${sqlLit(FIXTURE_EMAIL)}, ${sqlLit(PENDING_EMAIL)});
DELETE FROM interview_cohorts WHERE id IN (${sqlLit(COHORT_EXPIRED)}, ${sqlLit(COHORT_OPEN)});`);
}

/** Inserts the fixture rows, in FK order. Does not create any R2 object (a missing key is fine). */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, closed_at, created_by)
VALUES
  (${sqlLit(COHORT_EXPIRED)}, 'invited', 'A4', 'RA 846 expired cohort', ${sqlInt(0)}, 'closed', datetime('now','-37 months'), 'ra846-operator'),
  (${sqlLit(COHORT_OPEN)}, 'invited', 'A4', 'RA 846 open cohort', ${sqlInt(0)}, 'open', NULL, 'ra846-operator');
INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status, sent_at, created_by)
VALUES (${sqlLit(INVITATION_EXPIRED)}, ${sqlLit(COHORT_EXPIRED)}, ${sqlLit(FIXTURE_EMAIL)},
        'RA 846 Expired Person', 'RA 846 Synthetic Firm', 'installer', 'sent', datetime('now'), 'ra846-operator');
INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, email, person_name, organisation_name, role_title,
   channel_role, country, sectors_json, sector_other, status)
VALUES
  (${sqlLit(RESPONDENT_EXPIRED)}, ${sqlLit(INVITATION_EXPIRED)}, ${sqlLit(COHORT_EXPIRED)}, 'invitation',
   ${sqlLit(FIXTURE_EMAIL)}, 'RA 846 Expired Person', 'RA 846 Synthetic Firm', 'RA 846 Role',
   'installer', 'PT', '["solar_hybrid"]', 'RA 846 synthetic other', 'active'),
  (${sqlLit(RESPONDENT_PENDING)}, NULL, ${sqlLit(COHORT_OPEN)}, 'invitation',
   ${sqlLit(PENDING_EMAIL)}, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'withdrawn');
INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, mode, status)
VALUES (${sqlLit(RESPONSE_EXPIRED)}, ${sqlLit(RESPONDENT_EXPIRED)}, 'A4', 'A4@2', 'form', 'in_progress');
INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, source)
VALUES (${sqlLit(ANSWER_EXPIRED)}, ${sqlLit(RESPONSE_EXPIRED)}, 'A4.01', ${sqlInt(1)}, 'answered',
        'RA 846 synthetic answer', 'form');
INSERT INTO interview_messages (id, response_id, seq, role, content)
VALUES (${sqlLit(MESSAGE_EXPIRED)}, ${sqlLit(RESPONSE_EXPIRED)}, ${sqlInt(1)}, 'respondent',
        'RA 846 synthetic message');
INSERT INTO interview_reviews (id, response_id, recorded_by)
VALUES (${sqlLit(REVIEW_EXPIRED)}, ${sqlLit(RESPONSE_EXPIRED)}, 'ra846-operator');
INSERT INTO interview_verdicts
  (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
VALUES (${sqlLit(VERDICT_EXPIRED)}, ${sqlLit(RESPONSE_EXPIRED)}, 'H1', 'supports',
        'RA 846 synthetic evidence', 'ra846-operator');
INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
VALUES (${sqlLit(CONSENT_EXPIRED)}, ${sqlLit(RESPONDENT_EXPIRED)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, '["form"]', 'self');
INSERT INTO interview_artefacts
  (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256, status)
VALUES
  (${sqlLit(ARTEFACT_STORED)}, ${sqlLit(RESPONDENT_EXPIRED)}, ${sqlLit(RESPONSE_EXPIRED)},
   'interview-artefacts/irp_846raexp/ifa_846rastore', 'ra846-stored.pdf', 'application/pdf',
   ${sqlInt(1024)}, ${sqlLit(SHA256)}, 'stored'),
  (${sqlLit(ARTEFACT_PENDING)}, ${sqlLit(RESPONDENT_PENDING)}, NULL,
   'interview-artefacts/irp_846rapnd/ifa_846rapend', 'ra846-pending.pdf', 'application/pdf',
   ${sqlInt(1024)}, ${sqlLit(SHA256)}, 'delete_pending');`);
}

/** A numeric column from a `node:sqlite` row (numbers arrive as numbers). */
function countOf(row: Row, key: string): number {
  return Number(row[key] ?? 0);
}

/** Detailed reason the seed is not in the expected shape, or null when it is. */
function seedReadBack(): string | null {
  const row: Row = runSqlite(`SELECT
    (SELECT COUNT(*) FROM interview_cohorts WHERE id = ${sqlLit(COHORT_EXPIRED)} AND status = 'closed'
       AND closed_at IS NOT NULL AND closed_at < datetime('now','-36 months')
       AND closed_at > datetime('now','-38 months')) AS expiredCohort,
    (SELECT COUNT(*) FROM interview_invitations WHERE id = ${sqlLit(INVITATION_EXPIRED)} AND status = 'sent') AS invitation,
    (SELECT COUNT(*) FROM interview_responses WHERE id = ${sqlLit(RESPONSE_EXPIRED)} AND respondent_id = ${sqlLit(RESPONDENT_EXPIRED)}) AS responses,
    (SELECT COUNT(*) FROM interview_consents WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)}) AS consents,
    (SELECT COUNT(*) FROM interview_artefacts WHERE id = ${sqlLit(ARTEFACT_STORED)} AND status = 'stored') AS storedArtefact,
    (SELECT COUNT(*) FROM interview_artefacts WHERE id = ${sqlLit(ARTEFACT_PENDING)}
       AND respondent_id = ${sqlLit(RESPONDENT_PENDING)} AND status = 'delete_pending') AS pendingArtefact,
    (SELECT COUNT(*) FROM interview_respondents WHERE id = ${sqlLit(RESPONDENT_EXPIRED)} AND status = 'active') AS activeRespondent`)[0] ?? {};
  const keys = [
    "expiredCohort", "invitation", "responses", "consents",
    "storedArtefact", "pendingArtefact", "activeRespondent",
  ];
  const wrong = keys.filter((key) => countOf(row, key) !== 1);
  return wrong.length === 0 ? null : `seed read back: ${keys.map((key) => `${key}=${countOf(row, key)}`).join(" ")}`;
}

/** The expired respondent's per-table counts after a run. */
function expiredCounts(): Row {
  return runSqlite(`SELECT
    (SELECT COUNT(*) FROM interview_answers WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)})) AS answers,
    (SELECT COUNT(*) FROM interview_messages WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)})) AS messages,
    (SELECT COUNT(*) FROM interview_reviews WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)})) AS reviews,
    (SELECT COUNT(*) FROM interview_verdicts WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)})) AS verdicts,
    (SELECT COUNT(*) FROM interview_responses WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)}) AS responses,
    (SELECT COUNT(*) FROM interview_consents WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)}) AS consents,
    (SELECT COUNT(*) FROM interview_artefacts WHERE respondent_id = ${sqlLit(RESPONDENT_EXPIRED)}) AS artefacts`)[0] ?? {};
}

/** True when every expired-respondent table is empty. */
function expiredCountsZero(): boolean {
  const row = expiredCounts();
  return ["answers", "messages", "reviews", "verdicts", "responses", "consents", "artefacts"]
    .every((key) => countOf(row, key) === 0);
}

/** The expired respondent and its invitation, for the tombstone/erase assertion. */
function tombstoneState(): Row {
  return runSqlite(`SELECT
    r.status AS respondentStatus, r.email AS email, r.person_name AS personName,
    r.organisation_name AS organisationName, r.role_title AS roleTitle, r.country AS country,
    r.sectors_json AS sectorsJson, r.sector_other AS sectorOther,
    i.status AS invitationStatus, i.email AS invitationEmail, i.person_name AS invitationPersonName,
    i.organisation_name AS invitationOrganisationName
   FROM interview_respondents r, interview_invitations i
  WHERE r.id = ${sqlLit(RESPONDENT_EXPIRED)} AND i.id = ${sqlLit(INVITATION_EXPIRED)}`)[0] ?? {};
}

/** The status of an artefact row, or null when it is gone. */
function artefactStatus(id: string): string | null {
  const row: Row = runSqlite(`SELECT status FROM interview_artefacts WHERE id = ${sqlLit(id)}`)[0] ?? {};
  return typeof row.status === "string" ? row.status : null;
}

/** The child's output so far, ANSI colour codes removed. */
class ScheduledOutput {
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
  /** Each JSON object on a line containing `"event":"<event>"`, sliced from first `{` to last `}`. */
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

/** Polls for the two summary events against ONE deadline (D15); nulls on timeout. */
async function waitForPair(
  buf: ScheduledOutput, retentionMin: number, retryMin: number, deadline: number,
): Promise<{ retention: Row | null; retry: Row | null }> {
  for (;;) {
    const retention = buf.events("cron_interview_retention")[retentionMin - 1] ?? null;
    const retry = buf.events("cron_interview_pending_artefacts")[retryMin - 1] ?? null;
    if ((retention !== null && retry !== null) || Date.now() >= deadline) {
      return { retention, retry };
    }
    await sleep(SUMMARY_POLL_MS);
  }
}

/** Fails every named leg with the same reason (used by the early returns). */
function failIds(ids: readonly string[], detail: string): void {
  for (const id of ids) probe.fail(id, detail);
}

/** RA-846b–g: the real scheduled() entry on the probe's own worker instance. */
async function scheduledLegs(): Promise<void> {
  if (await portOpen(SCHEDULED_PORT)) {
    failIds(LEG_B_AND_UP, `port ${SCHEDULED_PORT} is already in use before spawn; refusing to drive a foreign process`);
    return;
  }
  const buf = new ScheduledOutput();
  const args = [
    "wrangler", "dev", "-c", "wrangler.dev.jsonc", "--port", String(SCHEDULED_PORT),
    "--inspector-port", INSPECTOR_PORT, "--test-scheduled",
  ];
  console.log(`[§8.A EBATT-846] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (c: Buffer) => buf.append(c));
  child.stderr?.on("data", (c: Buffer) => buf.append(c));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  try {
    if (!(await waitReady(child))) {
      failIds(LEG_B_AND_UP,
        `wrangler dev did not bind :${SCHEDULED_PORT} within ${READY_TIMEOUT_MS / 1000}s ` +
        `(exit=${child.exitCode} signal=${child.signalCode}):\n${buf.tail()}`);
      return;
    }
    const url = `http://localhost:${SCHEDULED_PORT}/__scheduled?cron=${CRON}`;

    const first = await probeFetch(url, {}, { label: "§8.A EBATT-846 GET /__scheduled", retries: 0 });
    if (!probe.check("846b", first.status === HTTP_OK,
      `status=${first.status} body=${first.text.slice(0, 200)}\n${buf.tail()}`)) {
      failIds(LEG_C_AND_UP, "RA-846b: /__scheduled did not return 200");
      return;
    }

    const firstPair = await waitForPair(buf, 1, 1, Date.now() + SUMMARY_TIMEOUT_MS);
    if (firstPair.retention === null || firstPair.retry === null) {
      failIds(LEG_C_AND_UP,
        `no retention+retry summary within ${SUMMARY_TIMEOUT_MS / 1000}s:\n${buf.tail()}`);
      return;
    }
    const combined = JSON.stringify(firstPair.retention) + JSON.stringify(firstPair.retry);
    const leaks = ["@e2e.invalid", "ra846", "interview-artefacts/"]
      .filter((needle) => combined.includes(needle));
    probe.check("846c",
      countOf(firstPair.retention, "withdrawn") >= 1 &&
        countOf(firstPair.retry, "deleted") >= 1 &&
        leaks.length === 0,
      `retention=${JSON.stringify(firstPair.retention)} retry=${JSON.stringify(firstPair.retry)} ` +
        `leaks=${JSON.stringify(leaks)}`);

    probe.check("846d", expiredCountsZero(), JSON.stringify(expiredCounts()));

    const tomb = tombstoneState();
    const nulls = ["email", "personName", "organisationName", "roleTitle", "country", "sectorsJson", "sectorOther"]
      .every((key) => tomb[key] === null);
    probe.check("846e",
      tomb.respondentStatus === "withdrawn" && nulls &&
        tomb.invitationStatus === "withdrawn" &&
        tomb.invitationEmail === null && tomb.invitationPersonName === null &&
        tomb.invitationOrganisationName === null,
      JSON.stringify(tomb));

    probe.check("846f", artefactStatus(ARTEFACT_PENDING) === "deleted",
      `ARTEFACT_PENDING=${artefactStatus(ARTEFACT_PENDING)}`);

    let secondStatus: number;
    try {
      const second = await probeFetch(url, {}, { label: "§8.A EBATT-846 GET /__scheduled (2)", retries: 0 });
      secondStatus = second.status;
    } catch (error) {
      probe.fail("846g", `second /__scheduled threw: ${errorText(error)}\n${buf.tail()}`);
      return;
    }
    if (secondStatus !== HTTP_OK) {
      probe.fail("846g", `second /__scheduled status=${secondStatus}\n${buf.tail()}`);
      return;
    }
    const secondPair = await waitForPair(buf, 2, 2, Date.now() + SUMMARY_TIMEOUT_MS);
    probe.check("846g",
      secondPair.retention !== null && secondPair.retry !== null &&
        countOf(secondPair.retention, "scanned") === 0 &&
        countOf(secondPair.retry, "scanned") === 0 &&
        expiredCountsZero() && artefactStatus(ARTEFACT_PENDING) === "deleted",
      `retention=${JSON.stringify(secondPair.retention)} retry=${JSON.stringify(secondPair.retry)} ` +
        `counts=${JSON.stringify(expiredCounts())} pending=${artefactStatus(ARTEFACT_PENDING)}`);
  } finally {
    await teardown(child);
  }
}

/** RA-846h: cleanup must remove every fixture row. */
function recordCleanup(): void {
  try {
    cleanup();
    const row: Row = runSqlite(`SELECT
      (SELECT COUNT(*) FROM interview_artefacts WHERE respondent_id IN (${respondentIds()})) AS artefacts,
      (SELECT COUNT(*) FROM interview_answers WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}))) AS answers,
      (SELECT COUNT(*) FROM interview_messages WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}))) AS messages,
      (SELECT COUNT(*) FROM interview_reviews WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}))) AS reviews,
      (SELECT COUNT(*) FROM interview_verdicts WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id IN (${respondentIds()}))) AS verdicts,
      (SELECT COUNT(*) FROM interview_responses WHERE respondent_id IN (${respondentIds()})) AS responses,
      (SELECT COUNT(*) FROM interview_consents WHERE respondent_id IN (${respondentIds()})) AS consents,
      (SELECT COUNT(*) FROM interview_respondents WHERE id IN (${respondentIds()})) AS respondents,
      (SELECT COUNT(*) FROM interview_invitations WHERE id = ${sqlLit(INVITATION_EXPIRED)} OR email IN (${sqlLit(FIXTURE_EMAIL)}, ${sqlLit(PENDING_EMAIL)})) AS invitations,
      (SELECT COUNT(*) FROM interview_cohorts WHERE id IN (${sqlLit(COHORT_EXPIRED)}, ${sqlLit(COHORT_OPEN)})) AS cohorts`)[0] ?? {};
    const keys = [
      "artefacts", "answers", "messages", "reviews", "verdicts",
      "responses", "consents", "respondents", "invitations", "cohorts",
    ];
    const left = keys.filter((key) => countOf(row, key) !== 0);
    probe.check("846h", left.length === 0,
      left.length === 0 ? "no fixture row remains"
        : `leftover rows: ${left.map((key) => `${key}=${countOf(row, key)}`).join(" ")}`);
  } catch (error) {
    probe.fail("846h", errorText(error));
  }
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    cleanup();
    seed();
    const detail = seedReadBack();
    cleanup();
    if (detail !== null) throw new Error(detail);
    console.log("EBATT-846 seed ok");
    return;
  }
  console.log(`[§8.A EBATT-846] BASE_URL=${BASE_URL} SCHEDULED_PORT=${SCHEDULED_PORT}`);
  let seeded = false;
  try {
    cleanup();
    seed();
    seeded = true;
    const detail = seedReadBack();
    probe.check("846a", detail === null, detail ?? "seed read back");
    await scheduledLegs();
  } catch (error) {
    probe.fail("846-setup", errorText(error));
  } finally {
    if (seeded) recordCleanup();
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-interview-retention.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-846 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
