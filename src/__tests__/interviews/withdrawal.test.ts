/**
 * EBATT-720 Sprint 1 cases 1-13 (SPEC §5, plan §6): `src/lib/interviews/withdrawal.ts` over real
 * SQLite with `PRAGMA foreign_keys = ON` and BOTH interview migrations applied, through the shared
 * `node:sqlite` D1 adapter. The adapter runs a batch as ONE transaction (BEGIN → statements →
 * COMMIT, ROLLBACK + rethrow on error) and reports a `RETURNING` statement's rows as `results`, so
 * case 1's counts are the rows D1 actually removed and case 12 is a real rollback, not a mock.
 *
 * Case 1's seed is the spec's (3 answers, 2 messages, 1 review, 1 verdict, 0 artefacts, 1 response,
 * 2 consents), so a drift between `STEP` and `withdrawalStatements`' order fails case 1 when it
 * moves an index onto a table with a different count. The counts are not all distinct: a swap
 * between two equal-count steps (reviews/verdicts/responses, or messages/consents) would still
 * pass. Fixtures are synthetic (`ra720-` ids, "RA synthetic …" text; A5).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database, R2Bucket, R2Object, R2ObjectBody, R2Objects } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";
import {
  eraseInvitationContact,
  findWithdrawTarget,
  removeArtefactObjects,
  retryPendingArtefacts,
  withdrawInvitation,
  withdrawRespondent,
  type WithdrawOutcome,
} from "@/lib/interviews/withdrawal";
import { respondentWithdrawSchema } from "@/lib/interviews/withdrawal-bodies";

const COHORT = "ra720-cohort";
const INVITATION = "ra720-inv-1";
const RESPONDENT = "ra720-rsp-1";
const RESPONSE = "ra720-resp-1";

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  ({ db: d1, runs } = createSqliteD1(db));
});

afterEach(() => {
  // EBATT-727: a bucket left in the context would turn cases 11 and 13's "all pending" into deletes.
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
  db.close();
});

/** SQL literal for the synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

function seedCohort(id = COHORT): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES (${lit(id)}, 'invited', 'A4', 'RA720 cohort', 'ra720-operator');
  `);
}

interface SeedInvitation {
  id?: string;
  email?: string;
  personName?: string | null;
  organisationName?: string | null;
  status?: string;
}

function seedInvitation(input: SeedInvitation = {}): void {
  const id = input.id ?? INVITATION;
  const email = input.email ?? "ra720-r1@e2e.invalid";
  const personName = input.personName === undefined ? "RA synthetic person" : input.personName;
  const organisationName = input.organisationName === undefined ? "RA synthetic firm" : input.organisationName;
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
    VALUES (${lit(id)}, ${lit(COHORT)}, ${lit(email)}, ${lit(personName)},
            ${lit(organisationName)}, 'installer', ${lit(input.status ?? "sent")}, 'ra720-operator');
  `);
}

interface SeedRespondent {
  id?: string;
  invitationId?: string | null;
  source?: string;
  userId?: string | null;
  manufacturerUserId?: string | null;
  status?: string;
  withdrawnAt?: string | null;
}

/** Every profile column set, so the tombstone has something to NULL. */
function seedRespondent(input: SeedRespondent = {}): void {
  const id = input.id ?? RESPONDENT;
  db.exec(`
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, manufacturer_user_id, email, person_name,
       organisation_name, role_title, channel_role, country, sectors_json, sector_other, status,
       withdrawn_at)
    VALUES (${lit(id)}, ${lit(input.invitationId === undefined ? INVITATION : input.invitationId)},
            ${lit(COHORT)}, ${lit(input.source ?? "invitation")}, ${lit(input.userId === undefined ? "ra720-user-1" : input.userId)},
            ${lit(input.manufacturerUserId ?? null)}, 'ra720-r1@e2e.invalid', 'RA synthetic person',
            'RA synthetic firm', 'RA synthetic role', 'installer', 'PT', '["solar_hybrid"]',
            'RA synthetic other', ${lit(input.status ?? "active")}, ${lit(input.withdrawnAt ?? null)});
  `);
}

function seedResponse(respondentId: string, id = RESPONSE): void {
  db.exec(`
    INSERT INTO interview_responses
      (id, respondent_id, guide_id, bank_version, mode, status)
    VALUES (${lit(id)}, ${lit(respondentId)}, 'A4', 'A4@2', 'form', 'in_progress');
  `);
}

function seedAnswer(responseId: string, n: number, id = `ra720-ans-${n}`): void {
  db.exec(`
    INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, answer_text, source)
    VALUES (${lit(id)}, ${lit(responseId)}, 'A4.0${n}', 1, 'answered',
            'RA synthetic answer ${n}', 'form');
  `);
}

function seedMessage(responseId: string, seq: number, role: string): void {
  db.exec(`
    INSERT INTO interview_messages (id, response_id, seq, role, content)
    VALUES ('ra720-msg-${seq}', ${lit(responseId)}, ${seq}, ${lit(role)}, 'RA synthetic message ${seq}');
  `);
}

function seedReview(responseId: string): void {
  db.exec(`
    INSERT INTO interview_reviews (id, response_id, recorded_by)
    VALUES ('ra720-rvw-1', ${lit(responseId)}, 'ra720-staff');
  `);
}

function seedVerdict(responseId: string): void {
  db.exec(`
    INSERT INTO interview_verdicts
      (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
    VALUES ('ra720-vrd-1', ${lit(responseId)}, 'H1', 'supports', 'RA synthetic evidence', 'ra720-staff');
  `);
}

function seedConsent(respondentId: string, n: number, superseded: boolean): void {
  db.exec(`
    INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method, accepted_at, superseded_at)
    VALUES ('ra720-con-${n}', ${lit(respondentId)}, 'consent@1', '["form"]', 'self',
            '2026-03-0${n} 05:06:07', ${superseded ? "'2026-03-05 05:06:07'" : "NULL"});
  `);
}

interface SeedArtefact {
  id?: string;
  /** A2 needs a non-null value here, or "the kept row holds no description" passes vacuously. */
  description?: string | null;
  uploadedBy?: string | null;
}

function seedArtefact(respondentId: string, responseId: string, input: SeedArtefact = {}): void {
  const id = input.id ?? "ra720-art-1";
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256,
       description, uploaded_by, status)
    VALUES (${lit(id)}, ${lit(respondentId)}, ${lit(responseId)},
            'interview-artefacts/${respondentId}/${id}', 'ra720-synthetic.txt', 'text/plain',
            42, '${"a".repeat(64)}', ${lit(input.description ?? null)},
            ${lit(input.uploadedBy ?? null)}, 'stored');
  `);
}

/**
 * EBATT-846 C12: a terminal `deleted` row as the global retry leaves it — the object is gone, the
 * identity is nulled and `file_name` is the id. A later withdrawal must not resurrect it.
 */
function seedDeletedArtefact(respondentId: string, id: string): void {
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256,
       description, uploaded_by, status)
    VALUES (${lit(id)}, ${lit(respondentId)}, NULL,
            'interview-artefacts/${respondentId}/${id}', ${lit(id)}, 'text/plain', 42,
            '${"a".repeat(64)}', 'RA720 retained marker', NULL, 'deleted');
  `);
}

interface FakeBucket {
  bucket: R2Bucket;
  deletes: string[];
  /** The D1 log at the moment of each delete call, so the ordering case reads real statements. */
  logAtDelete: string[][];
}

/** A bucket that records each delete and the D1 log beside it; `reject` keys reject. */
function fakeArtefactBucket(input: { reject?: readonly string[] } = {}): FakeBucket {
  const deletes: string[] = [];
  const logAtDelete: string[][] = [];
  const bucket: R2Bucket = {
    put: async (key: string): Promise<R2Object> => ({ key, size: 0, etag: "", uploaded: new Date(0) }),
    get: async (): Promise<R2ObjectBody | null> => null,
    delete: (key: string | string[]): Promise<void> => {
      const keys = Array.isArray(key) ? key : [key];
      deletes.push(...keys);
      logAtDelete.push(runs.map((entry) => entry.sql));
      if (keys.some((one) => (input.reject ?? []).includes(one))) {
        return Promise.reject(new Error("r2 refused the delete"));
      }
      return Promise.resolve();
    },
    head: async (): Promise<R2Object | null> => null,
    list: async (): Promise<R2Objects> => ({ objects: [], truncated: false }),
  };
  return { bucket, deletes, logAtDelete };
}

/** Put the fake bucket in the Cloudflare context, where `interviewArtefactBucket()` reads it. */
function setContextBucket(bucket: R2Bucket): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { PROJECT_DOCS: bucket } };
}

const artefactKey = (id: string): string => `interview-artefacts/${RESPONDENT}/${id}`;

/** The full invited respondent of cases 1-5 and 12: 3 answers, 2 messages, 1 review, 1 verdict. */
function seedFullInvited(): void {
  seedCohort();
  seedInvitation();
  seedRespondent({ manufacturerUserId: "ra720-mfr-1" });
  seedResponse(RESPONDENT);
  seedAnswer(RESPONSE, 1);
  seedAnswer(RESPONSE, 2);
  seedAnswer(RESPONSE, 3);
  seedMessage(RESPONSE, 1, "respondent");
  seedMessage(RESPONSE, 2, "interviewer");
  seedReview(RESPONSE);
  seedVerdict(RESPONSE);
  seedConsent(RESPONDENT, 1, true);
  seedConsent(RESPONDENT, 2, false);
}

async function count(sql: string, ...args: unknown[]): Promise<number> {
  const row = await d1.prepare(sql).bind(...args).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

const respondentRow = async (id = RESPONDENT): Promise<Record<string, unknown> | null> =>
  d1.prepare("SELECT * FROM interview_respondents WHERE id = ?1").bind(id).first<Record<string, unknown>>();

const invitationRow = async (id = INVITATION): Promise<Record<string, unknown> | null> =>
  d1.prepare("SELECT * FROM interview_invitations WHERE id = ?1").bind(id).first<Record<string, unknown>>();

/** Six per-table reads, each able to fail on its own (never one aggregate). */
async function responseFootprint(respondentId: string): Promise<number[]> {
  return Promise.all([
    count("SELECT COUNT(*) AS n FROM interview_answers WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ?1)", respondentId),
    count("SELECT COUNT(*) AS n FROM interview_messages WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ?1)", respondentId),
    count("SELECT COUNT(*) AS n FROM interview_reviews WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ?1)", respondentId),
    count("SELECT COUNT(*) AS n FROM interview_verdicts WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ?1)", respondentId),
    count("SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id = ?1", respondentId),
    count("SELECT COUNT(*) AS n FROM interview_consents WHERE respondent_id = ?1", respondentId),
  ]);
}

async function withdrawSeeded(): Promise<Extract<WithdrawOutcome, { kind: "withdrawn" }>> {
  const outcome = await withdrawInvitation(d1, INVITATION);
  if (outcome.kind !== "withdrawn") throw new Error(`expected withdrawn, got ${outcome.kind}`);
  return outcome;
}

async function withdrawFull(): Promise<Extract<WithdrawOutcome, { kind: "withdrawn" }>> {
  seedFullInvited();
  return withdrawSeeded();
}

describe("EBATT-720 Sprint 1 — the withdrawal batch over real SQLite", () => {
  it("case 1: reports one RETURNING row count per table from a single batch", async () => {
    const { result } = await withdrawFull();
    expect(result.deleted).toEqual({
      answers: 3, messages: 2, reviews: 1, verdicts: 1,
      artefactRows: 0, responses: 1, consents: 2,
    });
    expect(result.artefactsPendingDeletion).toBe(0);
    expect(result.invitationWithdrawn).toBe(true);
    expect(typeof result.withdrawnAt).toBe("string");
    expect(result.withdrawnAt).not.toBe("");
  });

  it("case 2: leaves 0 rows for the respondent in each of the six tables", async () => {
    await withdrawFull();
    expect(await responseFootprint(RESPONDENT)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("case 3: tombstones the respondent row and keeps the identifying columns", async () => {
    const { result } = await withdrawFull();
    const row = await respondentRow();
    expect(row).not.toBeNull();
    for (const column of [
      "email", "person_name", "organisation_name", "role_title",
      "country", "sectors_json", "sector_other", "user_id", "manufacturer_user_id",
    ]) {
      expect(row?.[column], column).toBeNull();
    }
    expect(row?.status).toBe("withdrawn");
    expect(row?.withdrawn_at).toBe(result.withdrawnAt);
    expect(row?.id).toBe(RESPONDENT);
    expect(row?.invitation_id).toBe(INVITATION);
    expect(row?.cohort_id).toBe(COHORT);
    expect(row?.source).toBe("invitation");
    expect(row?.channel_role).toBe("installer");
  });

  it("case 4: moves the invitation to withdrawn and keeps its contact as the marker", async () => {
    await withdrawFull();
    const row = await invitationRow();
    expect(row?.status).toBe("withdrawn");
    expect(row?.email).toBe("ra720-r1@e2e.invalid");
    expect(row?.person_name).toBe("RA synthetic person");
    expect(row?.organisation_name).toBe("RA synthetic firm");
  });

  it("case 5: leaves a second respondent in the same cohort untouched", async () => {
    seedFullInvited();
    const second = "ra720-rsp-2";
    const secondInvitation = "ra720-inv-2";
    seedInvitation({ id: secondInvitation, email: "ra720-r2@e2e.invalid" });
    seedRespondent({ id: second, invitationId: secondInvitation, userId: "ra720-user-2" });
    seedResponse(second, "ra720-resp-2");
    seedAnswer("ra720-resp-2", 1, "ra720-ans-2-1");
    seedConsent(second, 3, false);
    const before = await responseFootprint(second);
    const rowBefore = await respondentRow(second);

    await withdrawSeeded();

    expect(await responseFootprint(second)).toEqual(before);
    expect(before).toEqual([1, 0, 0, 0, 1, 1]);
    const row = await respondentRow(second);
    expect(row).toEqual(rowBefore);
    expect(row?.status).toBe("active");
    expect(row?.email).toBe("ra720-r1@e2e.invalid");
  });

  it("case 6: keeps a registration respondent's user_id and issues no invitation statement", async () => {
    seedCohort();
    seedRespondent({ source: "user_registration", invitationId: null, userId: "ra720-user-reg" });
    seedResponse(RESPONDENT);
    seedAnswer(RESPONSE, 1);
    const outcome = await withdrawRespondent(d1, {
      id: RESPONDENT, invitationId: null, status: "active",
    });
    expect(outcome.kind).toBe("withdrawn");
    if (outcome.kind !== "withdrawn") return;
    expect(outcome.result.invitationWithdrawn).toBe(false);

    const row = await respondentRow();
    expect(row?.user_id).toBe("ra720-user-reg");
    expect(row?.email).toBeNull();
    expect(row?.person_name).toBeNull();
    expect(
      runs.filter((entry) => entry.sql.includes("interview_invitations")),
      "a respondent with no invitation must issue no invitation statement",
    ).toEqual([]);
  });

  it("case 7: keeps a vendor registration respondent's manufacturer_user_id", async () => {
    seedCohort();
    seedRespondent({
      source: "vendor_registration", invitationId: null, userId: null,
      manufacturerUserId: "ra720-vendor-1",
    });
    const outcome = await withdrawRespondent(d1, {
      id: RESPONDENT, invitationId: null, status: "active",
    });
    expect(outcome.kind).toBe("withdrawn");
    const row = await respondentRow();
    expect(row?.manufacturer_user_id).toBe("ra720-vendor-1");
    expect(row?.user_id).toBeNull();
  });

  it("case 8: withdraws a sent invitation with no respondent row and zero counts", async () => {
    seedCohort();
    seedInvitation();
    const outcome = await withdrawInvitation(d1, INVITATION);
    expect(outcome).toEqual({
      kind: "withdrawn",
      result: {
        withdrawnAt: null,
        deleted: { answers: 0, messages: 0, reviews: 0, verdicts: 0, artefactRows: 0, responses: 0, consents: 0 },
        artefactsPendingDeletion: 0,
        invitationWithdrawn: true,
      },
    });
    expect((await invitationRow())?.status).toBe("withdrawn");
  });

  it("case 9: refuses an invitation that is not sent", async () => {
    seedCohort();
    seedInvitation({ status: "revoked" });
    const outcome = await withdrawInvitation(d1, INVITATION);
    expect(outcome).toEqual({ kind: "invitation_not_sent" });
    expect((await invitationRow())?.status).toBe("revoked");
  });

  it("case 10: reports an already-withdrawn respondent without touching withdrawn_at", async () => {
    seedCohort();
    seedRespondent({ invitationId: null, status: "withdrawn", withdrawnAt: "2026-01-02 03:04:05" });
    const outcome = await withdrawRespondent(d1, {
      id: RESPONDENT, invitationId: null, status: "withdrawn",
    });
    expect(outcome).toEqual({ kind: "already_withdrawn" });
    expect((await respondentRow())?.withdrawn_at).toBe("2026-01-02 03:04:05");
  });

  it("case 11: keeps an artefact row as delete_pending and still deletes the response", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedResponse(RESPONDENT);
    seedAnswer(RESPONSE, 1);
    seedArtefact(RESPONDENT, RESPONSE);

    const outcome = await withdrawRespondent(d1, {
      id: RESPONDENT, invitationId: INVITATION, status: "active",
    });
    expect(outcome.kind).toBe("withdrawn");
    if (outcome.kind !== "withdrawn") return;
    expect(outcome.result.deleted.artefactRows).toBe(0);
    expect(outcome.result.deleted.responses).toBe(1);
    expect(outcome.result.artefactsPendingDeletion).toBe(1);

    const artefact = await d1
      .prepare("SELECT id, status, response_id FROM interview_artefacts WHERE respondent_id = ?1")
      .bind(RESPONDENT)
      .first<{ id: string; status: string; response_id: string | null }>();
    expect(artefact).toMatchObject({ id: "ra720-art-1", status: "delete_pending", response_id: null });
    expect(await count("SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id = ?1", RESPONDENT)).toBe(0);
  });

  it("case 12: rolls the whole batch back when a statement throws", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedResponse(RESPONDENT);
    seedAnswer(RESPONSE, 1);
    seedConsent(RESPONDENT, 1, false);

    const hooked = createSqliteD1(db, (sql) => {
      if (sql.trimStart().startsWith("UPDATE interview_respondents")) throw new Error("stop");
    });

    await expect(
      withdrawRespondent(hooked.db, { id: RESPONDENT, invitationId: INVITATION, status: "active" }),
    ).rejects.toThrow("stop");

    expect(await responseFootprint(RESPONDENT)).toEqual([1, 0, 0, 0, 1, 1]);
    expect((await respondentRow())?.status).toBe("active");
    expect((await invitationRow())?.status).toBe("sent");
  });

  it("case 13: reports every artefact pending, validates the body and never names the account tables", async () => {
    const rows = [{ id: "ra720-art-1", r2Key: "interview-artefacts/ra720-rsp-1/ra720-art-1" }];
    expect(await removeArtefactObjects(rows)).toEqual({
      removedIds: [], pendingIds: ["ra720-art-1"],
    });
    expect(await removeArtefactObjects([])).toEqual({ removedIds: [], pendingIds: [] });

    expect(respondentWithdrawSchema.safeParse({ confirm: true }).success).toBe(true);
    for (const raw of [{}, { confirm: false }, { confirm: true, extra: 1 }]) {
      expect(respondentWithdrawSchema.safeParse(raw).success, JSON.stringify(raw)).toBe(false);
    }

    await withdrawFull();
    const accountStatements = runs.filter(
      (entry) => entry.sql.includes("users") || entry.sql.includes("user_sessions"),
    );
    expect(accountStatements, "withdrawing from the interview is not closing the account").toEqual([]);
  });

  it("C12 (EBATT-846): a terminal deleted artefact row is not re-listed or re-marked pending", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedResponse(RESPONDENT);
    seedArtefact(RESPONDENT, RESPONSE, {
      id: "ra720-art-c12-stored", description: "RA720 synthetic description", uploadedBy: "ra720-user-1",
    });
    seedDeletedArtefact(RESPONDENT, "ra720-art-c12-deleted");
    const fake = fakeArtefactBucket();
    const before = await d1
      .prepare("SELECT * FROM interview_artefacts WHERE id = ?1")
      .bind("ra720-art-c12-deleted")
      .first<Record<string, unknown>>();

    const outcome = await withdrawRespondent(d1, {
      id: RESPONDENT, invitationId: INVITATION, status: "active",
    }, fake.bucket);

    expect(outcome.kind).toBe("withdrawn");
    if (outcome.kind !== "withdrawn") return;
    expect(outcome.result.artefactsPendingDeletion).toBe(0);
    expect(fake.deletes).toEqual([artefactKey("ra720-art-c12-stored")]);
    const remaining = await d1
      .prepare("SELECT * FROM interview_artefacts WHERE respondent_id = ?1")
      .bind(RESPONDENT)
      .all<Record<string, unknown>>();
    expect(remaining.results).toEqual([before]);
  });
});

describe("EBATT-720 Sprint 2 — operator lookups and erase-contact over real SQLite", () => {
  it("case 19: findWithdrawTarget returns the row's fields, a null invitation and null for unknown ids", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();

    expect(await findWithdrawTarget(d1, RESPONDENT)).toEqual({
      id: RESPONDENT, invitationId: INVITATION, status: "active",
    });

    const registration = "ra720-rsp-reg";
    seedRespondent({ id: registration, invitationId: null, source: "user_registration" });
    expect(await findWithdrawTarget(d1, registration)).toEqual({
      id: registration, invitationId: null, status: "active",
    });

    expect(await findWithdrawTarget(d1, "ra720-rsp-unknown")).toBeNull();
  });

  it("case 20: erases a withdrawn or revoked invitation and leaves a sent one untouched", async () => {
    seedCohort();
    const withdrawnId = "ra720-inv-withdrawn";
    const revokedId = "ra720-inv-revoked";
    const sentId = "ra720-inv-sent";
    seedInvitation({ id: withdrawnId, email: "ra720-wd@e2e.invalid", status: "withdrawn" });
    seedInvitation({ id: revokedId, email: "ra720-rv@e2e.invalid", status: "revoked" });
    seedInvitation({ id: sentId, email: "ra720-sent@e2e.invalid", status: "sent" });

    expect(await eraseInvitationContact(d1, withdrawnId)).toBe(true);
    const withdrawnRow = await invitationRow(withdrawnId);
    expect(withdrawnRow?.email).toBeNull();
    expect(withdrawnRow?.person_name).toBeNull();
    expect(withdrawnRow?.organisation_name).toBeNull();
    expect(withdrawnRow?.status).toBe("withdrawn");

    expect(await eraseInvitationContact(d1, revokedId)).toBe(true);
    const revokedRow = await invitationRow(revokedId);
    expect(revokedRow?.email).toBeNull();
    expect(revokedRow?.person_name).toBeNull();
    expect(revokedRow?.organisation_name).toBeNull();
    expect(revokedRow?.status).toBe("revoked");

    expect(await eraseInvitationContact(d1, sentId)).toBe(false);
    const sentRow = await invitationRow(sentId);
    expect(sentRow?.email).toBe("ra720-sent@e2e.invalid");
    expect(sentRow?.person_name).toBe("RA synthetic person");
    expect(sentRow?.organisation_name).toBe("RA synthetic firm");
    expect(sentRow?.status).toBe("sent");
  });

  it("case 21: the operator path withdraws then erases, leaving no address or interview rows", async () => {
    seedFullInvited();

    const target = await findWithdrawTarget(d1, RESPONDENT);
    expect(target).toEqual({ id: RESPONDENT, invitationId: INVITATION, status: "active" });
    if (target === null) return;

    const outcome = await withdrawRespondent(d1, target);
    expect(outcome.kind).toBe("withdrawn");
    if (outcome.kind !== "withdrawn") return;
    expect(outcome.result.deleted).toEqual({
      answers: 3, messages: 2, reviews: 1, verdicts: 1,
      artefactRows: 0, responses: 1, consents: 2,
    });
    expect(outcome.result.invitationWithdrawn).toBe(true);

    expect(await eraseInvitationContact(d1, INVITATION)).toBe(true);
    expect((await invitationRow())?.email).toBeNull();
    expect((await respondentRow())?.email).toBeNull();
    expect(await responseFootprint(RESPONDENT)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1", RESPONDENT)).toBe(0);
  });

  it("A8: a revoked invitation stays revoked and reports invitationWithdrawn false", async () => {
    seedCohort();
    seedInvitation({ status: "revoked" });
    seedRespondent();

    const outcome = await withdrawInvitation(d1, INVITATION);

    expect(outcome.kind).toBe("withdrawn");
    if (outcome.kind !== "withdrawn") return;
    expect(outcome.result.invitationWithdrawn).toBe(false);
    const invitation = await invitationRow();
    expect(invitation?.status).toBe("revoked");
    expect(invitation?.email).toBe("ra720-r1@e2e.invalid");
    const respondent = await respondentRow();
    expect(respondent?.status).toBe("withdrawn");
    expect(respondent?.email).toBeNull();
  });
});

/**
 * EBATT-727 Sprint 1 cases 15-18 and amendment A2: the storage step now deletes each object from
 * PROJECT_DOCS before the batch runs. The bucket is a fake in the Cloudflare context (the default
 * parameter reads it), so case 11 and 13 above stay the "no bucket" contract unchanged.
 */
describe("EBATT-727 Sprint 1 — the withdrawal storage step deletes the objects", () => {
  /** Two seeded stored rows and a context bucket; the deletion order is a load in itself. */
  async function withdrawTwoArtefacts(input: { reject?: readonly string[] } = {}): Promise<{
    fake: FakeBucket;
    result: Extract<WithdrawOutcome, { kind: "withdrawn" }>["result"];
  }> {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedResponse(RESPONDENT);
    for (const id of ["ra720-art-1", "ra720-art-2"]) {
      seedArtefact(RESPONDENT, RESPONSE, {
        id, description: "RA synthetic description", uploadedBy: "ra720-user-1",
      });
    }
    const fake = fakeArtefactBucket(input);
    setContextBucket(fake.bucket);
    const outcome = await withdrawRespondent(d1, {
      id: RESPONDENT, invitationId: INVITATION, status: "active",
    });
    if (outcome.kind !== "withdrawn") throw new Error(`expected withdrawn, got ${outcome.kind}`);
    return { fake, result: outcome.result };
  }

  it("case 15: removeArtefactObjects(rows, bucket) deletes each key and reports all removed", async () => {
    const fake = fakeArtefactBucket();
    const rows = [
      { id: "ra720-art-1", r2Key: artefactKey("ra720-art-1") },
      { id: "ra720-art-2", r2Key: artefactKey("ra720-art-2") },
    ];
    expect(await removeArtefactObjects(rows, fake.bucket)).toEqual({
      removedIds: ["ra720-art-1", "ra720-art-2"], pendingIds: [],
    });
    expect(fake.deletes).toEqual([artefactKey("ra720-art-1"), artefactKey("ra720-art-2")]);
  });

  it("case 16: a withdrawal deletes both objects, then both rows, and reports nothing pending", async () => {
    const { fake, result } = await withdrawTwoArtefacts();
    expect(fake.deletes).toEqual([artefactKey("ra720-art-1"), artefactKey("ra720-art-2")]);
    expect(result.deleted.artefactRows).toBe(2);
    expect(result.artefactsPendingDeletion).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1", RESPONDENT)).toBe(0);
  });

  it("case 17 + A2: one rejected delete keeps that row pending, stripped of its identity", async () => {
    const rejected = artefactKey("ra720-art-2");
    const { fake, result } = await withdrawTwoArtefacts({ reject: [rejected] });
    expect(result.deleted.artefactRows).toBe(1);
    expect(result.artefactsPendingDeletion).toBe(1);
    expect(fake.deletes).toEqual([artefactKey("ra720-art-1"), rejected]);

    const kept = await d1
      .prepare("SELECT id, status, response_id, description, uploaded_by, file_name FROM interview_artefacts WHERE respondent_id = ?1")
      .bind(RESPONDENT)
      .first<{
        id: string; status: string; response_id: string | null;
        description: string | null; uploaded_by: string | null; file_name: string;
      }>();
    expect(kept).toEqual({
      id: "ra720-art-2",
      status: "delete_pending",
      response_id: null,
      description: null,
      uploaded_by: null,
      file_name: "ra720-art-2",
    });
  });

  it("case 18: every object delete runs before the batch touches an artefact row", async () => {
    const { fake, result } = await withdrawTwoArtefacts();
    expect(result.artefactsPendingDeletion).toBe(0);
    expect(fake.logAtDelete).toHaveLength(2);
    for (const log of fake.logAtDelete) {
      expect(log.some((sql) => sql.includes("SELECT id, r2_key FROM interview_artefacts"))).toBe(true);
      expect(
        log.some((sql) => /DELETE FROM interview_artefacts|UPDATE interview_artefacts/.test(sql)),
        `an artefact row was touched before its object: ${log.join(" | ")}`,
      ).toBe(false);
    }
    const after = runs.map((entry) => entry.sql);
    expect(after.some((sql) => sql.includes("DELETE FROM interview_artefacts"))).toBe(true);
    expect(after.some((sql) => sql.includes("UPDATE interview_artefacts"))).toBe(true);
  });
});

/**
 * EBATT-727 Sprint 4 amendment A9 (PROVISIONAL): the erase-contact retry of a withdrawn
 * respondent's `delete_pending` rows. Real SQLite and the fake bucket of the cases above, so the
 * counts are the DELETE's own RETURNING rows.
 */
describe("EBATT-727 Sprint 4 — A9 retryPendingArtefacts", () => {
  function seedPending(respondentId: string, id: string, status = "delete_pending"): void {
    db.exec(`
      INSERT INTO interview_artefacts
        (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256,
         description, uploaded_by, status)
      VALUES (${lit(id)}, ${lit(respondentId)}, NULL,
              'interview-artefacts/${respondentId}/${id}', ${lit(id)}, 'application/pdf', 42,
              '${"a".repeat(64)}', NULL, NULL, ${lit(status)});
    `);
  }

  const artefactRows = (respondentId: string): Promise<number> =>
    count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1", respondentId);
  const pendingRows = (respondentId: string): Promise<number> =>
    count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1 AND status = 'delete_pending'", respondentId);

  it("(a) removes both pending rows whose objects the bucket accepted", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedPending(RESPONDENT, "ra727-art-a");
    seedPending(RESPONDENT, "ra727-art-b");
    const fake = fakeArtefactBucket();

    expect(await retryPendingArtefacts(d1, RESPONDENT, fake.bucket)).toEqual({
      removed: 2, stillPending: 0,
    });
    expect(fake.deletes).toHaveLength(2);
    expect(await artefactRows(RESPONDENT)).toBe(0);
  });

  it("(b) keeps the row whose object the bucket rejected", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedPending(RESPONDENT, "ra727-art-a");
    seedPending(RESPONDENT, "ra727-art-b");
    const fake = fakeArtefactBucket({ reject: [artefactKey("ra727-art-b")] });

    expect(await retryPendingArtefacts(d1, RESPONDENT, fake.bucket)).toEqual({
      removed: 1, stillPending: 1,
    });
    expect(await pendingRows(RESPONDENT)).toBe(1);
    const kept = await d1
      .prepare("SELECT id, status FROM interview_artefacts WHERE respondent_id = ?1")
      .bind(RESPONDENT)
      .first<{ id: string; status: string }>();
    expect(kept).toEqual({ id: "ra727-art-b", status: "delete_pending" });
  });

  it("(c) makes no R2 call and no DELETE when nothing is pending", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    const fake = fakeArtefactBucket();

    expect(await retryPendingArtefacts(d1, RESPONDENT, fake.bucket)).toEqual({
      removed: 0, stillPending: 0,
    });
    expect(fake.deletes).toEqual([]);
    expect(runs.some((entry) => entry.sql.includes("DELETE FROM interview_artefacts"))).toBe(false);
  });

  it("(d) leaves a stored row of the same respondent and another respondent's row untouched", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedResponse(RESPONDENT);
    seedArtefact(RESPONDENT, RESPONSE, { id: "ra727-art-stored" });
    seedPending(RESPONDENT, "ra727-art-pending");
    seedInvitation({ id: "ra720-inv-2", email: "ra720-r2@e2e.invalid" });
    seedRespondent({ id: "ra720-rsp-2", invitationId: "ra720-inv-2", userId: "ra720-user-2" });
    seedPending("ra720-rsp-2", "ra727-art-other");
    const fake = fakeArtefactBucket();

    expect(await retryPendingArtefacts(d1, RESPONDENT, fake.bucket)).toEqual({
      removed: 1, stillPending: 0,
    });
    expect(fake.deletes).toEqual([artefactKey("ra727-art-pending")]);
    expect(await artefactRows(RESPONDENT)).toBe(1);
    expect(await pendingRows("ra720-rsp-2")).toBe(1);
  });

  it("(e) with no bucket every pending row stays and no DELETE runs", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedPending(RESPONDENT, "ra727-art-a");
    seedPending(RESPONDENT, "ra727-art-b");

    expect(await retryPendingArtefacts(d1, RESPONDENT, null)).toEqual({
      removed: 0, stillPending: 2,
    });
    expect(await pendingRows(RESPONDENT)).toBe(2);
    expect(runs.some((entry) => entry.sql.includes("DELETE FROM interview_artefacts"))).toBe(false);
  });
});
