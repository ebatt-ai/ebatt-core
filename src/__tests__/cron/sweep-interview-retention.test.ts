/**
 * EBATT-846 Sprint 2 (SPEC §5, plan §14.4–§14.5): `sweepInterviewRetention` over real SQLite.
 *
 * Migrations 0100 + 0101 + 0111 are applied to `:memory:` with `PRAGMA foreign_keys = ON`, and the
 * shared `node:sqlite` D1 adapter runs each withdrawal batch as a real transaction. The clock is
 * fixed (`NOW`) and every seeded close time is a SQL `datetime(...)` expression, so no assertion
 * depends on the wall clock. Fixtures are synthetic (`ra846-` ids, `@e2e.invalid` addresses,
 * "RA846 synthetic …" text). The fake bucket records each deleted key, so object deletion is
 * observed rather than inferred.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type {
  D1Database, R2Bucket, R2Object, R2ObjectBody, R2Objects,
} from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import { sweepInterviewRetention } from "@/lib/cron/sweep-interview-retention";

const NOW = "2026-12-02T03:00:00Z";

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-cohort-closed-at"));
  ({ db: d1 } = createSqliteD1(db));
});

afterEach(() => {
  db.close();
});

/** SQL literal for synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

interface SeedCohort {
  id: string;
  /** A SQL expression for `closed_at` (so the calendar maths is SQLite's), or null when open. */
  closedAt?: string | null;
}

function seedCohort(input: SeedCohort): void {
  const closed = input.closedAt ?? null;
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by, status, closed_at)
    VALUES (${lit(input.id)}, 'invited', 'A4', 'RA846 cohort', 'ra846-operator',
            ${closed === null ? "'open'" : "'closed'"}, ${closed ?? "NULL"});
  `);
}

interface SeedInvitation {
  id: string;
  cohortId: string;
  email: string;
  personName?: string | null;
  organisationName?: string | null;
  status?: string;
}

function seedInvitation(input: SeedInvitation): void {
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
    VALUES (${lit(input.id)}, ${lit(input.cohortId)}, ${lit(input.email)},
            ${lit(input.personName === undefined ? "RA846 Synthetic Person" : input.personName)},
            ${lit(input.organisationName === undefined ? "RA846 Synthetic Firm" : input.organisationName)},
            'installer', ${lit(input.status ?? "sent")}, 'ra846-operator');
  `);
}

interface SeedRespondent {
  id: string;
  cohortId: string;
  invitationId?: string | null;
  source?: string;
  userId?: string | null;
  status?: string;
  withdrawnAt?: string | null;
}

/** Every profile column set, so the tombstone has something to NULL. */
function seedRespondent(input: SeedRespondent): void {
  db.exec(`
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
       role_title, channel_role, country, sectors_json, sector_other, status, withdrawn_at)
    VALUES (${lit(input.id)}, ${lit(input.invitationId ?? null)}, ${lit(input.cohortId)},
            ${lit(input.source ?? "invitation")},
            ${lit(input.userId === undefined ? "ra846-user" : input.userId)},
            'ra846-r@e2e.invalid', 'RA846 Synthetic Person', 'RA846 Synthetic Firm',
            'RA846 Synthetic Role', 'installer', 'PT', '["solar_hybrid"]',
            'RA846 synthetic other', ${lit(input.status ?? "active")}, ${lit(input.withdrawnAt ?? null)});
  `);
}

function seedResponse(respondentId: string, id: string): void {
  db.exec(`
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, mode, status)
    VALUES (${lit(id)}, ${lit(respondentId)}, 'A4', 'A4@2', 'form', 'in_progress');
  `);
}

function seedChildTables(responseId: string): void {
  db.exec(`
    INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, answer_text, source)
    VALUES (${lit(`${responseId}-ans`)}, ${lit(responseId)}, 'A4.01', 1, 'answered',
            'RA846 synthetic answer', 'form');
    INSERT INTO interview_messages (id, response_id, seq, role, content)
    VALUES (${lit(`${responseId}-msg`)}, ${lit(responseId)}, 1, 'respondent', 'RA846 synthetic message');
    INSERT INTO interview_reviews (id, response_id, recorded_by)
    VALUES (${lit(`${responseId}-rvw`)}, ${lit(responseId)}, 'ra846-staff');
    INSERT INTO interview_verdicts
      (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
    VALUES (${lit(`${responseId}-vrd`)}, ${lit(responseId)}, 'H1', 'supports',
            'RA846 synthetic evidence', 'ra846-staff');
  `);
}

function seedConsent(respondentId: string): void {
  db.exec(`
    INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method, accepted_at)
    VALUES (${lit(`${respondentId}-con`)}, ${lit(respondentId)}, 'consent@1', '["form"]', 'self',
            '2026-03-01 05:06:07');
  `);
}

interface SeedArtefact {
  id: string;
  respondentId: string;
  responseId?: string | null;
  status?: string;
  description?: string | null;
  uploadedBy?: string | null;
  fileName?: string;
}

function seedArtefact(input: SeedArtefact): void {
  const fileName = input.fileName ?? "ra846-synthetic.txt";
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256,
       description, uploaded_by, status)
    VALUES (${lit(input.id)}, ${lit(input.respondentId)}, ${lit(input.responseId ?? null)},
            ${lit(artefactKey(input.respondentId, input.id))}, ${lit(fileName)}, 'text/plain', 42,
            '${"a".repeat(64)}', ${lit(input.description ?? null)},
            ${lit(input.uploadedBy ?? null)}, ${lit(input.status ?? "stored")});
  `);
}

const artefactKey = (respondentId: string, id: string): string =>
  `interview-artefacts/${respondentId}/${id}`;

interface FakeBucket {
  bucket: R2Bucket;
  deletes: string[];
}

/** A bucket that records each delete; `reject` keys reject. */
function fakeArtefactBucket(input: { reject?: readonly string[] } = {}): FakeBucket {
  const deletes: string[] = [];
  const bucket: R2Bucket = {
    put: async (key: string): Promise<R2Object> => ({ key, size: 0, etag: "", uploaded: new Date(0) }),
    get: async (): Promise<R2ObjectBody | null> => null,
    delete: (key: string | string[]): Promise<void> => {
      const keys = Array.isArray(key) ? key : [key];
      deletes.push(...keys);
      if (keys.some((one) => (input.reject ?? []).includes(one))) {
        return Promise.reject(new Error("r2 refused the delete"));
      }
      return Promise.resolve();
    },
    head: async (): Promise<R2Object | null> => null,
    list: async (): Promise<R2Objects> => ({ objects: [], truncated: false }),
  };
  return { bucket, deletes };
}

async function count(sql: string, ...args: unknown[]): Promise<number> {
  const row = await d1.prepare(sql).bind(...args).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

const respondentRow = async (id: string): Promise<Record<string, unknown> | null> =>
  d1.prepare("SELECT * FROM interview_respondents WHERE id = ?1").bind(id)
    .first<Record<string, unknown>>();

const invitationRow = async (id: string): Promise<Record<string, unknown> | null> =>
  d1.prepare("SELECT * FROM interview_invitations WHERE id = ?1").bind(id)
    .first<Record<string, unknown>>();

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

/** The full invited respondent of C2/C3/C6/C9: one row in each child table plus one consent. */
function seedFullInvited(prefix: string, closedAt: string): { respondent: string; invitation: string } {
  const respondent = `${prefix}-rsp`;
  const invitation = `${prefix}-inv`;
  seedCohort({ id: `${prefix}-cohort`, closedAt });
  seedInvitation({ id: invitation, cohortId: `${prefix}-cohort`, email: `${prefix}@e2e.invalid` });
  seedRespondent({ id: respondent, cohortId: `${prefix}-cohort`, invitationId: invitation });
  seedResponse(respondent, `${prefix}-resp`);
  seedChildTables(`${prefix}-resp`);
  seedConsent(respondent);
  return { respondent, invitation };
}

const EXPIRED = "datetime('2026-12-02T03:00:00Z','-36 months','-1 day')";

describe("EBATT-846 Sprint 2 — bounded 36-month retention sweep over real SQLite", () => {
  it("C1: selects only the exact cutoff and proves calendar months, not 1080 days", async () => {
    const inside = "ra846-c1-inside";
    const exact = "ra846-c1-exact";
    const open = "ra846-c1-open";
    for (const [prefix, closedAt] of [
      [inside, "datetime('2026-12-02T03:00:00Z','-35 months','-29 days')"],
      [exact, "datetime('2026-12-02T03:00:00Z','-36 months')"],
      [open, null],
    ] as const) {
      seedCohort({ id: `${prefix}-cohort`, closedAt });
      seedInvitation({ id: `${prefix}-inv`, cohortId: `${prefix}-cohort`, email: `${prefix}@e2e.invalid` });
      seedRespondent({ id: `${prefix}-rsp`, cohortId: `${prefix}-cohort`, invitationId: `${prefix}-inv` });
      seedResponse(`${prefix}-rsp`, `${prefix}-resp`);
      seedChildTables(`${prefix}-resp`);
      seedConsent(`${prefix}-rsp`);
    }

    const result = await sweepInterviewRetention(d1, fakeArtefactBucket().bucket, { nowIso: NOW });

    expect(result).toMatchObject({ scanned: 1, withdrawn: 1, failed: 0 });
    expect((await respondentRow(`${exact}-rsp`))?.status).toBe("withdrawn");
    for (const kept of [inside, open]) {
      expect((await respondentRow(`${kept}-rsp`))?.status, kept).toBe("active");
      expect(await responseFootprint(`${kept}-rsp`), kept).toEqual([1, 1, 1, 1, 1, 1]);
    }
    const months = await d1.prepare("SELECT datetime(?1, ?2) AS cutoff").bind(NOW, "-36 months")
      .first<{ cutoff: string }>();
    const days = await d1.prepare("SELECT datetime(?1, ?2) AS cutoff").bind(NOW, "-1080 days")
      .first<{ cutoff: string }>();
    expect(result.cutoff).toBe(months?.cutoff);
    expect(result.cutoff).not.toBe(days?.cutoff);
  });

  it("C2: removes every child row and both artefact rows through the passed bucket", async () => {
    const { respondent } = seedFullInvited("ra846-c2", EXPIRED);
    seedArtefact({ id: "ra846-c2-art-stored", respondentId: respondent, responseId: "ra846-c2-resp" });
    seedArtefact({
      id: "ra846-c2-art-pending", respondentId: respondent, responseId: "ra846-c2-resp",
      status: "delete_pending",
    });
    const fake = fakeArtefactBucket();

    const result = await sweepInterviewRetention(d1, fake.bucket, { nowIso: NOW });

    expect(result).toMatchObject({ scanned: 1, withdrawn: 1, failed: 0 });
    expect(await responseFootprint(respondent)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1", respondent)).toBe(0);
    expect(fake.deletes).toEqual([
      artefactKey(respondent, "ra846-c2-art-stored"),
      artefactKey(respondent, "ra846-c2-art-pending"),
    ]);
  });

  it("C3: tombstones the respondent and erases the invitation contact", async () => {
    const { respondent, invitation } = seedFullInvited("ra846-c3", EXPIRED);

    const result = await sweepInterviewRetention(d1, fakeArtefactBucket().bucket, { nowIso: NOW });

    expect(result).toMatchObject({ withdrawn: 1, contactsErased: 1, failed: 0 });
    const row = await respondentRow(respondent);
    expect(row?.status).toBe("withdrawn");
    for (const column of [
      "email", "person_name", "organisation_name", "role_title",
      "country", "sectors_json", "sector_other", "user_id",
    ]) {
      expect(row?.[column], column).toBeNull();
    }
    const invite = await invitationRow(invitation);
    expect(invite?.status).toBe("withdrawn");
    for (const column of ["email", "person_name", "organisation_name"]) {
      expect(invite?.[column], column).toBeNull();
    }
  });

  it("C4: withdraws a registration respondent without an invitation and keeps user_id", async () => {
    seedCohort({ id: "ra846-c4-cohort", closedAt: EXPIRED });
    seedRespondent({
      id: "ra846-c4-rsp", cohortId: "ra846-c4-cohort", source: "user_registration",
      userId: "ra846-c4-user",
    });
    seedResponse("ra846-c4-rsp", "ra846-c4-resp");
    seedChildTables("ra846-c4-resp");

    const result = await sweepInterviewRetention(d1, null, { nowIso: NOW });

    expect(result).toMatchObject({ scanned: 1, withdrawn: 1, contactsErased: 0, failed: 0 });
    const row = await respondentRow("ra846-c4-rsp");
    expect(row?.status).toBe("withdrawn");
    expect(row?.user_id).toBe("ra846-c4-user");
    expect(await responseFootprint("ra846-c4-rsp")).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("C5: erases contact of an already-withdrawn respondent without a second tombstone", async () => {
    seedCohort({ id: "ra846-c5-cohort", closedAt: EXPIRED });
    seedInvitation({
      id: "ra846-c5-inv", cohortId: "ra846-c5-cohort", email: "ra846-c5@e2e.invalid",
      status: "withdrawn",
    });
    seedRespondent({
      id: "ra846-c5-rsp", cohortId: "ra846-c5-cohort", invitationId: "ra846-c5-inv",
      status: "withdrawn", withdrawnAt: "2026-01-02 03:04:05",
    });

    const result = await sweepInterviewRetention(d1, null, { nowIso: NOW });

    expect(result).toMatchObject({ scanned: 1, withdrawn: 0, contactsErased: 1, failed: 0 });
    expect((await respondentRow("ra846-c5-rsp"))?.withdrawn_at).toBe("2026-01-02 03:04:05");
    const invite = await invitationRow("ra846-c5-inv");
    expect(invite?.email).toBeNull();
    expect(invite?.person_name).toBeNull();
    expect(invite?.organisation_name).toBeNull();
  });

  it("C6: a second run with the same clock scans nothing and changes nothing", async () => {
    const { respondent, invitation } = seedFullInvited("ra846-c6", EXPIRED);
    const bucket = fakeArtefactBucket().bucket;

    await sweepInterviewRetention(d1, bucket, { nowIso: NOW });
    const before = {
      respondent: await respondentRow(respondent),
      invitation: await invitationRow(invitation),
      artefacts: await count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1", respondent),
    };

    const second = await sweepInterviewRetention(d1, bucket, { nowIso: NOW });

    expect(second).toMatchObject({ scanned: 0, withdrawn: 0, contactsErased: 0, failed: 0 });
    expect(await respondentRow(respondent)).toEqual(before.respondent);
    expect(await invitationRow(invitation)).toEqual(before.invitation);
    expect(await count("SELECT COUNT(*) AS n FROM interview_artefacts WHERE respondent_id = ?1", respondent))
      .toBe(before.artefacts);
  });

  it("C7: processes one respondent per run under limit 1, then the other", async () => {
    seedCohort({ id: "ra846-c7-cohort", closedAt: EXPIRED });
    for (const suffix of ["a", "b"]) {
      seedInvitation({
        id: `ra846-c7-inv-${suffix}`, cohortId: "ra846-c7-cohort",
        email: `ra846-c7-${suffix}@e2e.invalid`,
      });
      seedRespondent({
        id: `ra846-c7-rsp-${suffix}`, cohortId: "ra846-c7-cohort",
        invitationId: `ra846-c7-inv-${suffix}`,
      });
      seedResponse(`ra846-c7-rsp-${suffix}`, `ra846-c7-resp-${suffix}`);
    }

    const first = await sweepInterviewRetention(d1, null, { nowIso: NOW, limit: 1 });
    expect(first).toMatchObject({ scanned: 1, withdrawn: 1 });
    expect((await respondentRow("ra846-c7-rsp-a"))?.status).toBe("withdrawn");
    expect((await respondentRow("ra846-c7-rsp-b"))?.status).toBe("active");

    const second = await sweepInterviewRetention(d1, null, { nowIso: NOW, limit: 1 });
    expect(second).toMatchObject({ scanned: 1, withdrawn: 1 });
    expect((await respondentRow("ra846-c7-rsp-b"))?.status).toBe("withdrawn");
  });

  it("C8: leaves a terminal deleted artefact row untouched and deletes only the stored key", async () => {
    seedCohort({ id: "ra846-c8-cohort", closedAt: EXPIRED });
    seedInvitation({ id: "ra846-c8-inv", cohortId: "ra846-c8-cohort", email: "ra846-c8@e2e.invalid" });
    seedRespondent({ id: "ra846-c8-rsp", cohortId: "ra846-c8-cohort", invitationId: "ra846-c8-inv" });
    seedResponse("ra846-c8-rsp", "ra846-c8-resp");
    seedArtefact({ id: "ra846-c8-art-stored", respondentId: "ra846-c8-rsp", responseId: "ra846-c8-resp" });
    seedArtefact({
      id: "ra846-c8-art-deleted", respondentId: "ra846-c8-rsp", status: "deleted",
      fileName: "ra846-audit-marker.txt", description: "RA846 retained marker",
    });
    const fake = fakeArtefactBucket();

    const result = await sweepInterviewRetention(d1, fake.bucket, { nowIso: NOW });

    expect(result).toMatchObject({ withdrawn: 1, failed: 0 });
    expect(fake.deletes).toEqual([artefactKey("ra846-c8-rsp", "ra846-c8-art-stored")]);
    const kept = await d1
      .prepare("SELECT id, status, file_name, description FROM interview_artefacts WHERE respondent_id = ?1")
      .bind("ra846-c8-rsp")
      .all<{ id: string; status: string; file_name: string; description: string | null }>();
    expect(kept.results).toEqual([{
      id: "ra846-c8-art-deleted",
      status: "deleted",
      file_name: "ra846-audit-marker.txt",
      description: "RA846 retained marker",
    }]);
  });

  it("C9: the result holds only counts and the cutoff, never seeded PII", async () => {
    const { respondent } = seedFullInvited("ra846-c9", EXPIRED);
    seedArtefact({
      id: "ra846-c9-art", respondentId: respondent,
      description: "RA846 synthetic description", uploadedBy: "ra846-user",
    });

    const result = await sweepInterviewRetention(d1, fakeArtefactBucket().bucket, { nowIso: NOW });

    expect(Object.keys(result).sort()).toEqual([
      "contactsErased", "cutoff", "failed", "scanned", "withdrawn",
    ]);
    const serialised = JSON.stringify(result);
    for (const secret of [
      "ra846-c9@e2e.invalid", "RA846 Synthetic Person", "RA846 Synthetic Firm",
      "RA846 synthetic answer", "RA846 synthetic message", "RA846 synthetic evidence",
      "interview-artefacts/", "ra846-c9-rsp",
    ]) {
      expect(serialised, secret).not.toContain(secret);
    }
  });

  it("C10: one failing respondent does not abort the run or the next respondent", async () => {
    seedCohort({ id: "ra846-c10-cohort", closedAt: EXPIRED });
    for (const suffix of ["a", "b"]) {
      seedInvitation({
        id: `ra846-c10-inv-${suffix}`, cohortId: "ra846-c10-cohort",
        email: `ra846-c10-${suffix}@e2e.invalid`,
      });
      seedRespondent({
        id: `ra846-c10-rsp-${suffix}`, cohortId: "ra846-c10-cohort",
        invitationId: `ra846-c10-inv-${suffix}`,
      });
      seedResponse(`ra846-c10-rsp-${suffix}`, `ra846-c10-resp-${suffix}`);
      seedChildTables(`ra846-c10-resp-${suffix}`);
    }
    let fired = false;
    const hooked = createSqliteD1(db, (sql) => {
      if (!fired && sql.trimStart().startsWith("UPDATE interview_respondents")) {
        fired = true;
        throw new Error("stop-c10");
      }
    });

    const result = await sweepInterviewRetention(hooked.db, null, { nowIso: NOW });

    expect(result).toMatchObject({ scanned: 2, withdrawn: 1, failed: 1 });
    expect((await respondentRow("ra846-c10-rsp-a"))?.status).toBe("active");
    expect(await responseFootprint("ra846-c10-rsp-a")).toEqual([1, 1, 1, 1, 1, 0]);
    expect((await respondentRow("ra846-c10-rsp-b"))?.status).toBe("withdrawn");
    expect(await responseFootprint("ra846-c10-rsp-b")).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("C11: a null bucket leaves the artefact delete_pending with its identity nulled", async () => {
    seedCohort({ id: "ra846-c11-cohort", closedAt: EXPIRED });
    seedInvitation({ id: "ra846-c11-inv", cohortId: "ra846-c11-cohort", email: "ra846-c11@e2e.invalid" });
    seedRespondent({ id: "ra846-c11-rsp", cohortId: "ra846-c11-cohort", invitationId: "ra846-c11-inv" });
    seedResponse("ra846-c11-rsp", "ra846-c11-resp");
    seedArtefact({
      id: "ra846-c11-art", respondentId: "ra846-c11-rsp", responseId: "ra846-c11-resp",
      description: "RA846 synthetic description", uploadedBy: "ra846-user",
    });

    const result = await sweepInterviewRetention(d1, null, { nowIso: NOW });

    expect(result).toMatchObject({ scanned: 1, withdrawn: 1, contactsErased: 1, failed: 0 });
    const kept = await d1
      .prepare(`SELECT status, response_id, description, uploaded_by, file_name
                  FROM interview_artefacts WHERE id = ?1`)
      .bind("ra846-c11-art")
      .first<{
        status: string; response_id: string | null; description: string | null;
        uploaded_by: string | null; file_name: string;
      }>();
    expect(kept).toEqual({
      status: "delete_pending",
      response_id: null,
      description: null,
      uploaded_by: null,
      file_name: "ra846-c11-art",
    });
  });
});
