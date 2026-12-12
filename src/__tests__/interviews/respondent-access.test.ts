/**
 * EBATT-713 Sprint 1 cases 1-5 (SPEC §5): src/lib/interviews/respondent-access.ts over real SQLite.
 * Migration 0100 is applied to `:memory:` through the shared adapter in `helpers/sqlite-d1.ts`,
 * which reports the engine's real `meta.changes`, so the partial unique index
 * `idx_interview_invitations_live` and the amended upsert of amendment A4 run on a real engine.
 *
 * EBATT-742 Sprint 1 cases 1-5 add `findWithdrawnInvitation` over the same real engine, with
 * migration 0101 applied for `interview_artefacts`.
 *
 * Seeding follows the index: at most one non-revoked invitation per address, so every status row
 * carries its own address. Does NOT prove: the route chain (respondent-route.test.ts) or a
 * `db.batch` on the edge (Sprint 2 case 8, Sprint 5's probe).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";
import {
  findSentInvitation,
  findWithdrawnInvitation,
  markInvitationOpened,
  upsertRespondentStatement,
  type RespondentInvitation,
  type RespondentStart,
} from "@/lib/interviews/respondent-access";

interface RespondentRow {
  id: string;
  invitation_id: string | null;
  cohort_id: string;
  source: string;
  user_id: string | null;
  email: string | null;
  person_name: string | null;
  organisation_name: string | null;
  role_title: string | null;
  channel_role: string | null;
  country: string | null;
  sectors_json: string | null;
  sector_other: string | null;
  status: string;
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  d1 = createSqliteD1(db).db;
});

afterEach(() => {
  db.close();
});

/** The invitations' cohort_id foreign key needs a cohort row first. */
function seedCohort(id = "icoh-1"): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${id}', 'invited', 'A4', 'Seeded cohort', 'u-operator-1');
  `);
}

interface SeedInvitation {
  id: string;
  cohortId?: string;
  email: string;
  personName?: string | null;
  organisationName?: string | null;
  channelRole?: string;
  status?: string;
}

function seedInvitation(input: SeedInvitation): void {
  const personName = input.personName === undefined ? null : input.personName;
  const organisationName = input.organisationName === undefined ? null : input.organisationName;
  const role = input.channelRole ?? "installer";
  const status = input.status ?? "sent";
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
    VALUES ('${input.id}', '${input.cohortId ?? "icoh-1"}', '${input.email}',
            ${personName === null ? "NULL" : `'${personName}'`},
            ${organisationName === null ? "NULL" : `'${organisationName}'`},
            '${role}', '${status}', 'u-operator-1');
  `);
}

/** An invitation value as `findSentInvitation` would return it. */
function invitation(over: Partial<RespondentInvitation> = {}): RespondentInvitation {
  return {
    id: "iinv-1",
    cohortId: "icoh-1",
    email: "invited@example.com",
    personName: "Pat Example",
    organisationName: "Example Ltd",
    channelRole: "installer",
    firstOpenedAt: null,
    ...over,
  };
}

function start(over: Partial<RespondentStart> = {}): RespondentStart {
  return {
    invitation: invitation(),
    userId: "u-respondent-1",
    sectors: ["solar_hybrid"],
    sectorOther: null,
    organisationName: null,
    roleTitle: "Field engineer",
    country: "PT",
    ...over,
  };
}

async function respondentRows(invitationId: string): Promise<RespondentRow[]> {
  const { results } = await d1
    .prepare("SELECT * FROM interview_respondents WHERE invitation_id = ?1")
    .bind(invitationId)
    .all<RespondentRow>();
  return results ?? [];
}

describe("EBATT-713 Sprint 1 — respondent access (case 1-2: findSentInvitation)", () => {
  it("returns the sent invitation and null for every other status", async () => {
    seedCohort();
    seedInvitation({
      id: "iinv-sent",
      email: "sent@example.com",
      personName: "Sent Person",
      organisationName: "Sent Org",
      channelRole: "specifier",
    });
    for (const status of ["draft", "sending", "send_failed", "revoked", "withdrawn"]) {
      seedInvitation({ id: `iinv-${status}`, email: `${status}@example.com`, status });
    }

    const found = await findSentInvitation(d1, "sent@example.com");
    expect(found).toEqual({
      id: "iinv-sent",
      cohortId: "icoh-1",
      email: "sent@example.com",
      personName: "Sent Person",
      organisationName: "Sent Org",
      channelRole: "specifier",
      firstOpenedAt: null,
    });

    for (const status of ["draft", "sending", "send_failed", "revoked", "withdrawn"]) {
      await expect(findSentInvitation(d1, `${status}@example.com`)).resolves.toBeNull();
    }
  });

  it("matches the address exactly, so a different or unnormalised input matches nothing", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-1", email: "invited@example.com" });

    await expect(findSentInvitation(d1, "other@example.com")).resolves.toBeNull();
    // The route normalises; the lookup's contract is exact match.
    await expect(findSentInvitation(d1, "Invited@example.com")).resolves.toBeNull();
    await expect(findSentInvitation(d1, " invited@example.com")).resolves.toBeNull();
  });
});

describe("EBATT-713 Sprint 1 — respondent access (case 3: markInvitationOpened)", () => {
  it("stamps first_opened_at once and keeps the first value", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-1", email: "invited@example.com" });

    await markInvitationOpened(d1, "iinv-1");
    const first = await d1
      .prepare("SELECT first_opened_at FROM interview_invitations WHERE id = 'iinv-1'")
      .first<{ first_opened_at: string | null }>();
    expect(first?.first_opened_at).toBeTruthy();
    expect(first?.first_opened_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    db.exec("UPDATE interview_invitations SET first_opened_at = '2026-01-02 03:04:05' WHERE id = 'iinv-1'");
    await markInvitationOpened(d1, "iinv-1");
    const second = await d1
      .prepare("SELECT first_opened_at FROM interview_invitations WHERE id = 'iinv-1'")
      .first<{ first_opened_at: string | null }>();
    expect(second?.first_opened_at).toBe("2026-01-02 03:04:05");
  });
});

describe("EBATT-713 Sprint 1 — respondent access (case 4-5: the guarded upsert)", () => {
  it("inserts one respondent row carrying the invitation's identity (case 4)", async () => {
    seedCohort();
    seedInvitation({
      id: "iinv-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Invited Org",
      channelRole: "specifier",
    });
    const found = await findSentInvitation(d1, "invited@example.com");
    expect(found).not.toBeNull();

    const result = await upsertRespondentStatement(d1, start({ invitation: found! })).run();
    expect(result.meta.changes).toBe(1);

    const rows = await respondentRows("iinv-1");
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.id).toMatch(/^irsp_[0-9a-f-]{36}$/);
    expect(row.invitation_id).toBe("iinv-1");
    expect(row.cohort_id).toBe("icoh-1");
    expect(row.source).toBe("invitation");
    expect(row.user_id).toBe("u-respondent-1");
    expect(row.email).toBe("invited@example.com");
    expect(row.person_name).toBe("Pat Example");
    expect(row.channel_role).toBe("specifier");
    expect(row.status).toBe("active");
    // The statement binds the start's profile values as given: a null organisationName stays null
    // (the "else the invitation's" fallback is the caller's job when it builds RespondentStart).
    expect(row.organisation_name).toBeNull();
    expect(row.role_title).toBe("Field engineer");
    expect(row.country).toBe("PT");
    expect(JSON.parse(row.sectors_json ?? "null")).toEqual(["solar_hybrid"]);
    expect(row.sector_other).toBeNull();
  });

  it("updates an active row in place and writes nothing to a withdrawn one or a revoked invitation (case 5)", async () => {
    seedCohort();
    seedInvitation({
      id: "iinv-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Invited Org",
    });
    const found = (await findSentInvitation(d1, "invited@example.com"))!;

    await upsertRespondentStatement(d1, start({ invitation: found })).run();
    const [firstRow] = await respondentRows("iinv-1");

    const second = await upsertRespondentStatement(
      d1,
      start({
        invitation: found,
        userId: "u-respondent-2",
        sectors: ["data_centre_ups", "solar_hybrid"],
        sectorOther: "Microgrids",
        organisationName: "Example Ltd",
        roleTitle: "Lead engineer",
        country: "ES",
      }),
    ).run();
    expect(second.meta.changes).toBe(1);

    const afterSecond = await respondentRows("iinv-1");
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0].id).toBe(firstRow.id);
    expect(afterSecond[0].user_id).toBe("u-respondent-2");
    expect(afterSecond[0].organisation_name).toBe("Example Ltd");
    expect(afterSecond[0].role_title).toBe("Lead engineer");
    expect(afterSecond[0].country).toBe("ES");
    expect(JSON.parse(afterSecond[0].sectors_json ?? "null")).toEqual([
      "data_centre_ups",
      "solar_hybrid",
    ]);
    expect(afterSecond[0].sector_other).toBe("Microgrids");

    // A withdrawn respondent keeps its statement: the DO UPDATE's WHERE excludes it.
    db.exec("UPDATE interview_respondents SET status = 'withdrawn' WHERE invitation_id = 'iinv-1'");
    const third = await upsertRespondentStatement(
      d1,
      start({ invitation: found, organisationName: "Should Not Land" }),
    ).run();
    expect(third.meta.changes).toBe(0);
    const afterThird = await respondentRows("iinv-1");
    expect(afterThird).toHaveLength(1);
    expect(afterThird[0].organisation_name).toBe("Example Ltd");
    expect(afterThird[0].status).toBe("withdrawn");

    // A revoked invitation is no match inside the write (A4): nothing is inserted.
    seedInvitation({ id: "iinv-revoked", email: "revoked@example.com" });
    db.exec("UPDATE interview_invitations SET status = 'revoked' WHERE id = 'iinv-revoked'");
    const revoked = await upsertRespondentStatement(
      d1,
      start({ invitation: invitation({ id: "iinv-revoked", email: "revoked@example.com" }) }),
    ).run();
    expect(revoked.meta.changes).toBe(0);
    await expect(respondentRows("iinv-revoked")).resolves.toHaveLength(0);
  });
});

/** A tombstone row as `TOMBSTONE_SQL` leaves it: status 'withdrawn', a stamp, the email nulled. */
function seedWithdrawnRespondent(input: {
  id: string;
  invitationId: string;
  cohortId?: string;
  withdrawnAt: string | null;
}): void {
  db.exec(`
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, status, withdrawn_at, email)
    VALUES ('${input.id}', '${input.invitationId}', '${input.cohortId ?? "icoh-1"}',
            'invitation', 'withdrawn',
            ${input.withdrawnAt === null ? "NULL" : `'${input.withdrawnAt}'`}, NULL);
  `);
}

/** One `interview_artefacts` row; every NOT NULL column per migration 0101:20-33. */
function seedArtefact(input: { id: string; respondentId: string; status: string }): void {
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, r2_key, file_name, content_type, size_bytes, sha256, status)
    VALUES ('${input.id}', '${input.respondentId}',
            'interview-artefacts/${input.respondentId}/${input.id}', 'file.pdf', 'application/pdf',
            1024, 'sha-${input.id}', '${input.status}');
  `);
}

describe("EBATT-742 Sprint 1 — findWithdrawnInvitation", () => {
  beforeEach(() => {
    db.exec(migrationSql("interview-capture-transcript-artefacts"));
  });

  it("returns a null stamp and a zero count for a withdrawal before consent (case 1)", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-w", email: "withdrawn@example.com", status: "withdrawn" });

    await expect(findWithdrawnInvitation(d1, "withdrawn@example.com")).resolves.toEqual({
      withdrawnAt: null,
      artefactsPendingDeletion: 0,
    });
  });

  it("returns the tombstone stamp and counts only the delete_pending artefacts (case 2)", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-w", email: "withdrawn@example.com", status: "withdrawn" });
    seedWithdrawnRespondent({
      id: "irsp-w",
      invitationId: "iinv-w",
      withdrawnAt: "2026-11-19 09:30:00",
    });
    seedArtefact({ id: "iart-1", respondentId: "irsp-w", status: "delete_pending" });
    seedArtefact({ id: "iart-2", respondentId: "irsp-w", status: "delete_pending" });
    seedArtefact({ id: "iart-3", respondentId: "irsp-w", status: "stored" });

    await expect(findWithdrawnInvitation(d1, "withdrawn@example.com")).resolves.toEqual({
      withdrawnAt: "2026-11-19 09:30:00",
      artefactsPendingDeletion: 2,
    });
  });

  it("returns null for every other invitation status (case 3)", async () => {
    seedCohort();
    for (const status of ["revoked", "sent", "draft", "send_failed"]) {
      seedInvitation({ id: `iinv-${status}`, email: `${status}@example.com`, status });
    }

    for (const status of ["revoked", "sent", "draft", "send_failed"]) {
      await expect(findWithdrawnInvitation(d1, `${status}@example.com`)).resolves.toBeNull();
    }
  });

  it("returns null once the operator erased the invitation's contact (case 4)", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-w", email: "erased@example.com", status: "withdrawn" });
    db.exec("UPDATE interview_invitations SET email = NULL WHERE id = 'iinv-w'");

    await expect(findWithdrawnInvitation(d1, "erased@example.com")).resolves.toBeNull();
  });

  it("matches the address exactly (case 5)", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-w", email: "withdrawn@example.com", status: "withdrawn" });

    await expect(findWithdrawnInvitation(d1, "unknown@example.com")).resolves.toBeNull();
    await expect(findWithdrawnInvitation(d1, "Withdrawn@example.com")).resolves.toBeNull();
  });

  it("counts only delete_pending when a deleted row is present (EBATT-846 case 12)", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-w", email: "withdrawn@example.com", status: "withdrawn" });
    seedWithdrawnRespondent({
      id: "irsp-w",
      invitationId: "iinv-w",
      withdrawnAt: "2026-11-19 09:30:00",
    });
    seedArtefact({ id: "iart-stored", respondentId: "irsp-w", status: "stored" });
    seedArtefact({ id: "iart-pending", respondentId: "irsp-w", status: "delete_pending" });
    seedArtefact({ id: "iart-deleted", respondentId: "irsp-w", status: "deleted" });

    await expect(findWithdrawnInvitation(d1, "withdrawn@example.com")).resolves.toEqual({
      withdrawnAt: "2026-11-19 09:30:00",
      artefactsPendingDeletion: 1,
    });
  });
});
