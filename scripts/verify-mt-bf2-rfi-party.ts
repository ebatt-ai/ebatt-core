/**
 * EBATT-638 §8.A Runtime Acceptance — MT_BF_2 (BF-2/R5): the manufacturer RFI
 * respond route requires the caller to be a transmittal recipient on the RFI's
 * project. A non-party (and a party to a different project) gets the same 404
 * an unknown RFI id returns and writes nothing; an addressed vendor still gets
 * 201, its rows are written, and the RFI becomes ANSWERED.
 *
 * WHY THIS PROBE EXISTS. The unit suite mocks D1 and the authz predicate, so it
 * cannot prove the join is valid SQLite on the real local D1, that the route's
 * module graph loads in the Worker, or that a denied call wrote zero rows. This
 * probe seeds its own fixture into the preview's local D1 (the SQLite workerd
 * serves) and drives the real HTTP route.
 *
 * LEGS. RA-638a (no cookie → 401, nothing written), b (non-party → 404), c
 * (denial body equals the unknown-id body; still OPEN, 0 responses, 0 messages),
 * d (party on another project → 404, still OPEN), h (unknown id → 404), e
 * (addressed party → 201), f (RFI ANSWERED, one response, one message), g (the
 * list and the gate agree on this one fixture), i (cleanup leaves nothing).
 * Legs print `PASS  RA-638<x>` / `FAIL  RA-638<x>` with exactly TWO spaces
 * (`scripts/ra-floor-guard.sh` counts `PASS  RA-`); no `.github/ra-floor.json`
 * edit. NEVER SELF-SKIPS: a missing local D1 or a failed seed prints every leg
 * as FAIL and exits 1 (#785). Exit 0 = all nine legs passed.
 *
 * Fixture ids are fixed and namespaced `638e0000-0000-4000-8000-00000000NNNN` (manufacturer
 * integers 6380001–6380003); P1/P2 are project_contexts rows, the namespace rfis and transmittals
 * reference since migration 0106. Seeded delete-then-insert, deleted again in `finally` (idempotent).
 *
 * Usage:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # FIXTURE.userId in users
 *   npm run preview                                   # BASE_URL default :8788
 *   npm run verify -- mt-bf2-rfi-party
 */
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

const uuid = (nnnn: string): string => `638e0000-0000-4000-8000-00000000${nnnn}`;

const P1 = uuid("0401");
const P2 = uuid("0402");
const THREAD_ID = uuid("0201");
const TX1 = uuid("0301");
const TX2 = uuid("0302");
const REC1 = uuid("0701");
const REC2 = uuid("0702");
const RFI_ID = uuid("0101");
const UNKNOWN_RFI_ID = uuid("09ff");
const MFR_USER_1 = uuid("0601");
const MFR_USER_2 = uuid("0602");
const MFR_USER_3 = uuid("0603");
const SESSION_1 = uuid("0501");
const SESSION_2 = uuid("0502");
const SESSION_3 = uuid("0503");

const ADDRESSED = 6380001;
const NON_PARTY = 6380002;
const OTHER_PROJECT = 6380003;

const FAR_FUTURE = 4102444800;
const RFI_BODY = "EBATT-638 RA";

const LEGS = [
  "RA-638a",
  "RA-638b",
  "RA-638c",
  "RA-638d",
  "RA-638h",
  "RA-638e",
  "RA-638f",
  "RA-638g",
  "RA-638i",
] as const;
type Leg = (typeof LEGS)[number];

const cleanupSql = (): string => `
PRAGMA foreign_keys = OFF;
DELETE FROM rfi_responses WHERE rfi_id = ${sqlText(RFI_ID)};
DELETE FROM rfis WHERE id = ${sqlText(RFI_ID)};
DELETE FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};
DELETE FROM transmittal_recipients WHERE id IN (${sqlText(REC1)}, ${sqlText(REC2)});
DELETE FROM transmittals WHERE id IN (${sqlText(TX1)}, ${sqlText(TX2)});
DELETE FROM threads WHERE id = ${sqlText(THREAD_ID)};
DELETE FROM project_contexts WHERE id IN (${sqlText(P1)}, ${sqlText(P2)});
DELETE FROM manufacturer_sessions WHERE id IN (${sqlText(SESSION_1)}, ${sqlText(SESSION_2)}, ${sqlText(SESSION_3)});
DELETE FROM manufacturer_users WHERE id IN (${sqlText(MFR_USER_1)}, ${sqlText(MFR_USER_2)}, ${sqlText(MFR_USER_3)});
DELETE FROM manufacturers WHERE id IN (${ADDRESSED}, ${NON_PARTY}, ${OTHER_PROJECT});
`.trim();

/** Parent-first so every FK resolves even when enforcement is active. */
const seedSql = (): string => `
PRAGMA foreign_keys = OFF;
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, created_at, updated_at) VALUES
  (${sqlText(P1)}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, ${sqlText("E2E MT-BF2 P1")}, 'battery', datetime('now'), datetime('now')),
  (${sqlText(P2)}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, ${sqlText("E2E MT-BF2 P2")}, 'battery', datetime('now'), datetime('now'));
INSERT INTO manufacturers (id, name) VALUES
  (${ADDRESSED}, ${sqlText("E2E MT-BF2 Addressed")}),
  (${NON_PARTY}, ${sqlText("E2E MT-BF2 Non-Party")}),
  (${OTHER_PROJECT}, ${sqlText("E2E MT-BF2 Other-Project")});
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, role, email_verified, account_status)
VALUES
  (${sqlText(MFR_USER_1)}, ${ADDRESSED}, ${sqlText("e2e-mt-bf2-1@ebatt.ai")}, 'admin', 1, 'active'),
  (${sqlText(MFR_USER_2)}, ${NON_PARTY}, ${sqlText("e2e-mt-bf2-2@ebatt.ai")}, 'admin', 1, 'active'),
  (${sqlText(MFR_USER_3)}, ${OTHER_PROJECT}, ${sqlText("e2e-mt-bf2-3@ebatt.ai")}, 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active) VALUES
  (${sqlText(SESSION_1)}, ${sqlText(MFR_USER_1)}, ${FAR_FUTURE}, 1),
  (${sqlText(SESSION_2)}, ${sqlText(MFR_USER_2)}, ${FAR_FUTURE}, 1),
  (${sqlText(SESSION_3)}, ${sqlText(MFR_USER_3)}, ${FAR_FUTURE}, 1);
INSERT INTO threads (id, project_id, thread_type, subject, created_by) VALUES
  (${sqlText(THREAD_ID)}, ${sqlText(P1)}, 'RFI', ${sqlText("E2E MT-BF2 RFI thread")}, ${sqlText(FIXTURE.userId)});
INSERT INTO transmittals
  (id, project_id, transmittal_no, subject, purpose_code, issued_by)
VALUES
  (${sqlText(TX1)}, ${sqlText(P1)}, ${sqlText("E2E-MTBF2-TX1")}, ${sqlText("E2E MT-BF2 transmittal 1")}, 'IFI', ${sqlText(FIXTURE.userId)}),
  (${sqlText(TX2)}, ${sqlText(P2)}, ${sqlText("E2E-MTBF2-TX2")}, ${sqlText("E2E MT-BF2 transmittal 2")}, 'IFI', ${sqlText(FIXTURE.userId)});
INSERT INTO transmittal_recipients (id, transmittal_id, party_id, delivery_method) VALUES
  (${sqlText(REC1)}, ${sqlText(TX1)}, ${sqlText(String(ADDRESSED))}, 'PORTAL'),
  (${sqlText(REC2)}, ${sqlText(TX2)}, ${sqlText(String(OTHER_PROJECT))}, 'PORTAL');
INSERT INTO rfis (id, project_id, rfi_no, thread_id, title, status, raised_by_party_id) VALUES
  (${sqlText(RFI_ID)}, ${sqlText(P1)}, ${sqlText("E2E-MTBF2-RFI-1")}, ${sqlText(THREAD_ID)}, ${sqlText("E2E MT-BF2 RFI")}, 'OPEN', ${sqlText(FIXTURE.userId)});
`.trim();

interface Body {
  success?: boolean;
  result?: { responseId?: string; messageId?: string; rfis?: Array<{ id?: string }> };
  error?: { type?: string; message?: string };
  metadata?: { apiVersion?: string; requestId?: string };
}

interface Answer {
  status: number;
  body: Body;
}

const cookie = (sessionId: string): string => `ebatt_mfr_session=${sessionId}`;

const parse = (text: string): Body => {
  try {
    return JSON.parse(text) as Body;
  } catch {
    return {};
  }
};

async function postRespond(id: string, sessionId: string | null): Promise<Answer> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (sessionId) headers.cookie = cookie(sessionId);
  const res = await probeFetch(
    `${BASE_URL}/api/v1/manufacturer/rfis/${id}/respond`,
    { method: "POST", headers, body: JSON.stringify({ body: RFI_BODY }) },
    { retries: 0, label: `EBATT-638 POST respond ${id}` },
  );
  return { status: res.status, body: parse(res.text) };
}

async function listRfis(sessionId: string): Promise<{ status: number; ids: string[] }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/manufacturer/rfis`,
    { headers: { cookie: cookie(sessionId) } },
    { retries: 0, label: "EBATT-638 GET manufacturer rfis" },
  );
  const body = parse(res.text);
  const ids = (body.result?.rfis ?? []).map((r) => String(r.id ?? ""));
  return { status: res.status, ids };
}

const count = (sql: string): number => Number(runSql(sql)[0]?.n ?? -1);
const scalar = (sql: string): unknown => runSql(sql)[0]?.["v"] ?? null;

const rfiStatus = (): unknown => scalar(`SELECT status AS v FROM rfis WHERE id = ${sqlText(RFI_ID)};`);
const responseCount = (): number => count(`SELECT count(*) AS n FROM rfi_responses WHERE rfi_id = ${sqlText(RFI_ID)};`);
const messageCount = (): number => count(`SELECT count(*) AS n FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};`);

function failAll(reason: string): never {
  for (const leg of LEGS) console.log(`FAIL  ${leg} — ${reason}`);
  process.exit(1);
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message.split("\n")[0] : String(err));

/** Runs one leg; a throw or a mismatch prints FAIL. True when the leg passed. */
async function runLeg(leg: Leg, pass: () => string, run: () => Promise<string | null>): Promise<boolean> {
  let problem: string | null;
  try {
    problem = await run();
  } catch (err) {
    problem = `threw: ${reasonOf(err)}`;
  }
  console.log(problem === null ? `PASS  ${leg}  ${pass()}` : `FAIL  ${leg} — ${problem}`);
  return problem === null;
}

const notFound = (a: Answer): string | null =>
  a.status === 404 && a.body.success === false && a.body.error?.type === "validation_error" && a.body.error?.message === "RFI not found"
    ? null
    : `status=${a.status} success=${String(a.body.success)} error=${JSON.stringify(a.body.error)}`;

async function main(): Promise<void> {
  try {
    runSql(cleanupSql());
    runSql(seedSql());
  } catch (err) {
    failAll(`seed failed: ${reasonOf(err)}`);
  }

  const results: boolean[] = [];
  try {
    let denied: Answer | null = null;
    let admitted: Answer | null = null;

    results.push(
      await runLeg(
        "RA-638a",
        () => "no cookie → 401, no message and no response row, RFI still OPEN",
        async () => {
          const a = await postRespond(RFI_ID, null);
          if (a.status !== 401) return `status=${a.status}`;
          if (a.body.success !== false) return `success=${String(a.body.success)}`;
          if (rfiStatus() !== "OPEN") return `status ${String(rfiStatus())}`;
          if (messageCount() !== 0) return `messages=${messageCount()}`;
          if (responseCount() !== 0) return `responses=${responseCount()}`;
          return null;
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638b",
        () => `vendor ${NON_PARTY} (no recipient row anywhere) → 404 RFI not found`,
        async () => {
          denied = await postRespond(RFI_ID, SESSION_2);
          return notFound(denied);
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638c",
        () => "non-party 404 equals the unknown-id 404; RFI OPEN, 0 responses, 0 messages",
        async () => {
          if (!denied) return "RA-638b produced no denial to compare";
          const unknown = await postRespond(UNKNOWN_RFI_ID, SESSION_2);
          const sameError = JSON.stringify(unknown.body.error) === JSON.stringify(denied.body.error);
          if (unknown.status !== denied.status) return `statuses differ: ${unknown.status} vs ${denied.status}`;
          if (!sameError) return `error bodies differ: ${JSON.stringify(unknown.body.error)} vs ${JSON.stringify(denied.body.error)}`;
          if (unknown.body.metadata?.apiVersion !== denied.body.metadata?.apiVersion) return "apiVersion differs";
          if (rfiStatus() !== "OPEN") return `status ${String(rfiStatus())}`;
          if (responseCount() !== 0) return `responses=${responseCount()}`;
          if (messageCount() !== 0) return `messages=${messageCount()}`;
          return null;
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638d",
        () => `vendor ${OTHER_PROJECT} (recipient on P2 only) → 404 against the P1 RFI; still OPEN, 0 responses`,
        async () => {
          const a = await postRespond(RFI_ID, SESSION_3);
          const bad = notFound(a);
          if (bad) return bad;
          if (rfiStatus() !== "OPEN") return `status ${String(rfiStatus())}`;
          if (responseCount() !== 0) return `responses=${responseCount()}`;
          return null;
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638h",
        () => "never-seeded RFI id → 404 RFI not found (pre-existing contract)",
        async () => notFound(await postRespond(UNKNOWN_RFI_ID, SESSION_1)),
      ),
    );

    results.push(
      await runLeg(
        "RA-638e",
        () => `addressed vendor ${ADDRESSED} → 201 with responseId and messageId`,
        async () => {
          admitted = await postRespond(RFI_ID, SESSION_1);
          if (admitted.status !== 201) return `status=${admitted.status} body=${JSON.stringify(admitted.body)}`;
          if (admitted.body.success !== true) return `success=${String(admitted.body.success)}`;
          if (!admitted.body.result?.responseId) return "responseId missing";
          if (!admitted.body.result?.messageId) return "messageId missing";
          return null;
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638f",
        () => "RFI ANSWERED; exactly 1 response and 1 INBOUND/PORTAL message from the addressed vendor",
        async () => {
          if (!admitted?.body.result?.messageId) return "RA-638e produced no messageId";
          if (rfiStatus() !== "ANSWERED") return `status ${String(rfiStatus())}`;
          if (responseCount() !== 1) return `responses=${responseCount()}`;
          const by = scalar(`SELECT responded_by_party_id AS v FROM rfi_responses WHERE rfi_id = ${sqlText(RFI_ID)};`);
          if (String(by) !== String(ADDRESSED)) return `responded_by_party_id=${String(by)}`;
          const msgId = scalar(`SELECT message_id AS v FROM rfi_responses WHERE rfi_id = ${sqlText(RFI_ID)};`);
          if (String(msgId) !== admitted.body.result.messageId) return `message_id=${String(msgId)}`;
          if (messageCount() !== 1) return `messages=${messageCount()}`;
          const from = scalar(`SELECT from_party_id AS v FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};`);
          if (String(from) !== String(ADDRESSED)) return `from_party_id=${String(from)}`;
          const dir = scalar(`SELECT direction AS v FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};`);
          if (String(dir) !== "INBOUND") return `direction=${String(dir)}`;
          const channel = scalar(`SELECT channel AS v FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};`);
          if (String(channel) !== "PORTAL") return `channel=${String(channel)}`;
          const body = scalar(`SELECT body AS v FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};`);
          if (String(body) !== RFI_BODY) return `body=${String(body)}`;
          return null;
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638g",
        () => "list and gate agree on this one fixture: the addressed vendor sees the RFI, the non-party does not",
        async () => {
          const addressed = await listRfis(SESSION_1);
          const nonParty = await listRfis(SESSION_2);
          if (addressed.status !== 200) return `addressed status=${addressed.status}`;
          if (nonParty.status !== 200) return `non-party status=${nonParty.status}`;
          if (!addressed.ids.includes(RFI_ID)) return `addressed list has ${addressed.ids.length} rows, RFI absent`;
          if (nonParty.ids.includes(RFI_ID)) return "non-party list contains the RFI";
          return null;
        },
      ),
    );

    results.push(
      await runLeg(
        "RA-638i",
        () => "cleanup left 0 rows for every seeded id",
        async () => {
          runSql(cleanupSql());
          const left =
            count(`SELECT count(*) AS n FROM rfis WHERE id = ${sqlText(RFI_ID)};`) +
            count(`SELECT count(*) AS n FROM rfi_responses WHERE rfi_id = ${sqlText(RFI_ID)};`) +
            count(`SELECT count(*) AS n FROM messages WHERE thread_id = ${sqlText(THREAD_ID)};`) +
            count(`SELECT count(*) AS n FROM transmittals WHERE id IN (${sqlText(TX1)}, ${sqlText(TX2)});`) +
            count(`SELECT count(*) AS n FROM transmittal_recipients WHERE id IN (${sqlText(REC1)}, ${sqlText(REC2)});`) +
            count(`SELECT count(*) AS n FROM threads WHERE id = ${sqlText(THREAD_ID)};`) +
            count(`SELECT count(*) AS n FROM project_contexts WHERE id IN (${sqlText(P1)}, ${sqlText(P2)});`) +
            count(`SELECT count(*) AS n FROM manufacturer_sessions WHERE id IN (${sqlText(SESSION_1)}, ${sqlText(SESSION_2)}, ${sqlText(SESSION_3)});`) +
            count(`SELECT count(*) AS n FROM manufacturer_users WHERE id IN (${sqlText(MFR_USER_1)}, ${sqlText(MFR_USER_2)}, ${sqlText(MFR_USER_3)});`) +
            count(`SELECT count(*) AS n FROM manufacturers WHERE id IN (${ADDRESSED}, ${NON_PARTY}, ${OTHER_PROJECT});`);
          return left === 0 ? null : `${left} seeded rows remain`;
        },
      ),
    );
  } finally {
    try {
      runSql(cleanupSql());
    } catch (err) {
      console.log(`FAIL  RA-638i — final cleanup threw: ${reasonOf(err)}`);
      results.push(false);
    }
  }

  process.exit(results.every(Boolean) ? 0 : 1);
}

void main();
