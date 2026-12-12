/**
 * EBATT-713 Sprint 2 cases 5-9 plus amendments A4 and A5 (SPEC §5, plan Phase 2.4):
 * `src/lib/interviews/response-queries.ts` over real SQLite, with the shipped
 * `upsertRespondentStatement` and `renewConsentStatements` inside the same `db.batch`. The shared
 * adapter in `helpers/sqlite-d1.ts` runs a batch as ONE transaction (BEGIN → statements → COMMIT,
 * ROLLBACK + rethrow on error) and reports the engine's real `meta.changes`, so case 8 is a real
 * rollback, not a mock.
 *
 * Case 6 proves amendment A1 (`started_at, rowid` keeps the resolved guide order inside one batch
 * second); case 10 proves A5's guide cap across two batches; case 11 proves A4's guarded response
 * INSERT after a revocation. Does NOT prove: workerd's `UPDATE … RETURNING` (Sprint 5's probe, with
 * Fallback A in the plan) or the route layer (Sprints 4-5).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";
import { getCurrentConsent } from "@/lib/interviews/consent-queries";
import {
  findSentInvitation,
  upsertRespondentStatement,
  type RespondentInvitation,
  type RespondentStart,
} from "@/lib/interviews/respondent-access";
import {
  completeInProgressResponses,
  listResponses,
  markCopyEmailOutcome,
  markResponseAiMode,
  startResponses,
} from "@/lib/interviews/response-queries";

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

interface ResponseRow {
  id: string;
  respondent_id: string;
  kind: string;
  guide_id: string;
  bank_version: string;
  mode: string;
  status: string;
  completion_basis: string | null;
  completed_at: string | null;
  copy_email_status: string | null;
  copy_email_address: string | null;
  copy_email_at: string | null;
}

interface ConsentRow {
  id: string;
  superseded_at: string | null;
}

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-copy-email-outcome"));
  db.exec(migrationSql("interview-consent-notice-given"));
  ({ db: d1, runs } = createSqliteD1(db));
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
    VALUES ('${input.id}', 'icoh-1', '${input.email}',
            ${personName === null ? "NULL" : `'${personName}'`},
            ${organisationName === null ? "NULL" : `'${organisationName}'`},
            '${role}', '${status}', 'u-operator-1');
  `);
}

/** A `sent` invitation, seeded and read back the way the route resolves it. */
async function sentInvitation(input: SeedInvitation): Promise<RespondentInvitation> {
  seedInvitation(input);
  const found = await findSentInvitation(d1, input.email);
  if (!found) throw new Error(`no sent invitation for ${input.email}`);
  return found;
}

function start(over: Partial<RespondentStart> = {}): RespondentStart {
  return {
    invitation: {
      id: "iinv-1",
      cohortId: "icoh-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
      channelRole: "installer",
      firstOpenedAt: null,
    },
    userId: "u-respondent-1",
    sectors: ["solar_hybrid"],
    sectorOther: null,
    organisationName: null,
    roleTitle: "Field engineer",
    country: "PT",
    ...over,
  };
}

async function respondentRow(invitationId = "iinv-1"): Promise<RespondentRow> {
  const row = await d1
    .prepare("SELECT * FROM interview_respondents WHERE invitation_id = ?1")
    .bind(invitationId)
    .first<RespondentRow>();
  if (!row) throw new Error(`no respondent row for ${invitationId}`);
  return row;
}

async function responseRows(respondentId: string): Promise<ResponseRow[]> {
  const { results } = await d1
    .prepare("SELECT * FROM interview_responses WHERE respondent_id = ?1 ORDER BY started_at, rowid")
    .bind(respondentId)
    .all<ResponseRow>();
  return results ?? [];
}

/** The two columns T1-T3 pin: the stored mode and whether the guard rewrote `updated_at`. */
async function responseState(id: string): Promise<{ mode: string; updated_at: string }> {
  const row = await d1
    .prepare("SELECT mode, updated_at FROM interview_responses WHERE id = ?1")
    .bind(id)
    .first<{ mode: string; updated_at: string }>();
  if (!row) throw new Error(`no response row for ${id}`);
  return row;
}

async function consentRows(respondentId: string): Promise<ConsentRow[]> {
  const { results } = await d1
    .prepare("SELECT id, superseded_at FROM interview_consents WHERE respondent_id = ?1 ORDER BY rowid")
    .bind(respondentId)
    .all<ConsentRow>();
  return results ?? [];
}

describe("EBATT-713 Sprint 2 — response queries (case 5: one-batch start)", () => {
  it("writes one respondent, one live consent and one pinned response in that statement order", async () => {
    seedCohort();
    const found = await sentInvitation({
      id: "iinv-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
    });

    const mark = runs.length;
    await startResponses(d1, start({ invitation: found }), ["form"], ["A4"]);

    // Batch order is the contract: respondent upsert, consent supersede, consent insert, response.
    const executed = runs.slice(mark).map((entry) => entry.sql);
    expect(executed).toHaveLength(4);
    expect(executed[0]).toContain("INSERT INTO interview_respondents");
    expect(executed[1]).toContain("UPDATE interview_consents");
    expect(executed[2]).toContain("INSERT INTO interview_consents");
    expect(executed[3]).toContain("INSERT INTO interview_responses");

    const respondent = await respondentRow();
    expect(respondent.id).toMatch(/^irsp_[0-9a-f-]{36}$/);
    expect(respondent.cohort_id).toBe("icoh-1");
    expect(respondent.source).toBe("invitation");
    expect(respondent.user_id).toBe("u-respondent-1");
    expect(respondent.email).toBe("invited@example.com");
    expect(respondent.person_name).toBe("Pat Example");
    expect(respondent.channel_role).toBe("installer");
    expect(respondent.status).toBe("active");
    expect(JSON.parse(respondent.sectors_json ?? "null")).toEqual(["solar_hybrid"]);

    const consents = await consentRows(respondent.id);
    expect(consents).toHaveLength(1);
    expect(consents[0].superseded_at).toBeNull();

    const responses = await responseRows(respondent.id);
    expect(responses).toHaveLength(1);
    expect(responses[0]).toMatchObject({
      respondent_id: respondent.id,
      kind: "interview",
      guide_id: "A4",
      bank_version: "A4@2",
      mode: "form",
      status: "in_progress",
      completion_basis: null,
      completed_at: null,
    });
  });
});

describe("EBATT-713 Sprint 2 — response queries (case 6: resolved guide order)", () => {
  it("lists two responses in the resolved order with their pinned bank versions", async () => {
    seedCohort();
    const found = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });

    await startResponses(d1, start({ invitation: found }), ["form"], ["A3", "A4"]);
    const respondent = await respondentRow();

    const responses = await listResponses(d1, respondent.id);
    expect(responses.map((response) => response.guideId)).toEqual(["A3", "A4"]);
    expect(responses.map((response) => response.bankVersion)).toEqual(["A3@1", "A4@2"]);
    expect(responses.every((response) => response.kind === "interview")).toBe(true);
    expect(responses.every((response) => response.mode === "form")).toBe(true);
    expect(responses.every((response) => response.status === "in_progress")).toBe(true);
  });
});

describe("EBATT-713 Sprint 2 — response queries (case 7: renewal)", () => {
  it("keeps the pinned responses while updating the profile and appending one consent", async () => {
    seedCohort();
    const found = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    await startResponses(d1, start({ invitation: found }), ["form"], ["A3", "A4"]);
    const respondent = await respondentRow();
    const before = await responseRows(respondent.id);

    // A renewal passes guides []: the pinned sets never move (SPEC §2).
    await startResponses(
      d1,
      start({
        invitation: found,
        sectors: ["data_centre_ups", "solar_hybrid"],
        organisationName: "Example Ltd",
        roleTitle: "Lead engineer",
      }),
      ["form"],
      [],
    );

    const after = await respondentRow();
    expect(after.id).toBe(respondent.id);
    expect(after.organisation_name).toBe("Example Ltd");
    expect(after.role_title).toBe("Lead engineer");
    expect(JSON.parse(after.sectors_json ?? "null")).toEqual(["data_centre_ups", "solar_hybrid"]);

    const renewed = await responseRows(respondent.id);
    expect(renewed.map((response) => response.id)).toEqual(before.map((response) => response.id));
    expect(renewed.map((response) => response.bank_version)).toEqual(["A3@1", "A4@2"]);

    const consents = await consentRows(respondent.id);
    expect(consents).toHaveLength(2);
    expect(consents.filter((row) => row.superseded_at === null)).toHaveLength(1);
  });
});

describe("EBATT-713 Sprint 2 — response queries (case 8: batch rollback)", () => {
  it("rolls every statement back when one throws, the transaction semantics db.batch gives", async () => {
    seedCohort();
    await sentInvitation({ id: "iinv-1", email: "invited@example.com" });

    // A second respondent row and a consent whose fixed id the failing insert below reuses.
    db.exec(`
      INSERT INTO interview_respondents (id, cohort_id, source)
      VALUES ('irsp-fixture', 'icoh-1', 'operator_entry');
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, accepted_at)
      VALUES ('icons-existing', 'irsp-fixture', 'consent@1', '["form"]', 'self', '2026-03-04 05:06:07');
    `);

    await expect(
      d1.batch([
        upsertRespondentStatement(d1, start()),
        d1
          .prepare(
            `INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
             VALUES (?1, ?2, 'consent@1', '["form"]', 'self')`,
          )
          .bind("icons-existing", "irsp-fixture"),
      ]),
    ).rejects.toThrow();

    // The respondent upsert that ran first is gone with the transaction.
    const { results } = await d1
      .prepare("SELECT * FROM interview_respondents WHERE invitation_id = 'iinv-1'")
      .all<RespondentRow>();
    expect(results ?? []).toHaveLength(0);

    // The pre-existing consent row is unchanged.
    const existing = await d1
      .prepare("SELECT * FROM interview_consents WHERE id = 'icons-existing'")
      .first<{ accepted_at: string; superseded_at: string | null }>();
    expect(existing?.accepted_at).toBe("2026-03-04 05:06:07");
    expect(existing?.superseded_at).toBeNull();
  });
});

describe("EBATT-713 Sprint 2 — response queries (case 9: completion)", () => {
  it("flips only in-progress rows, counts them, and keeps a pre-completed row's basis", async () => {
    seedCohort();
    const first = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    const second = await sentInvitation({ id: "iinv-2", email: "second@example.com" });

    // Scenario A: two in-progress responses.
    await startResponses(d1, start({ invitation: first }), ["form"], ["A3", "A4"]);
    const firstRespondent = await respondentRow("iinv-1");

    // Scenario B: an in-progress row beside a row completed earlier by an operator.
    await startResponses(d1, start({ invitation: second }), ["form"], ["A5", "A6"]);
    const secondRespondent = await respondentRow("iinv-2");
    db.exec(`
      UPDATE interview_responses
         SET status = 'complete', completion_basis = 'operator_entry', completed_at = '2000-01-01 00:00:00'
       WHERE respondent_id = '${secondRespondent.id}' AND guide_id = 'A6';
    `);

    await expect(completeInProgressResponses(d1, firstRespondent.id)).resolves.toBe(2);
    const completed = await responseRows(firstRespondent.id);
    expect(completed.every((row) => row.status === "complete")).toBe(true);
    expect(completed.every((row) => row.completion_basis === "respondent_submitted")).toBe(true);
    expect(completed.every((row) => row.completed_at !== null)).toBe(true);

    await expect(completeInProgressResponses(d1, secondRespondent.id)).resolves.toBe(1);
    const secondRows = await responseRows(secondRespondent.id);
    const a5 = secondRows.find((row) => row.guide_id === "A5")!;
    const a6 = secondRows.find((row) => row.guide_id === "A6")!;
    expect(a5.status).toBe("complete");
    expect(a5.completion_basis).toBe("respondent_submitted");
    expect(a5.completed_at).not.toBeNull();
    expect(a6.completion_basis).toBe("operator_entry");
    expect(a6.completed_at).toBe("2000-01-01 00:00:00");

    // A second call has nothing in progress to flip.
    await expect(completeInProgressResponses(d1, secondRespondent.id)).resolves.toBe(0);
  });
});

describe("EBATT-713 Sprint 2 — response queries (case 10: amendment A5 guide cap)", () => {
  it("never exceeds the cap when two batches carry different guides", async () => {
    seedCohort();

    // Different guides across two batches: the second batch adds nothing.
    const first = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    await startResponses(d1, start({ invitation: first }), ["form"], ["A3"]);
    await startResponses(d1, start({ invitation: first }), ["form"], ["A4"]);
    const firstRespondent = await respondentRow("iinv-1");
    const one = await responseRows(firstRespondent.id);
    expect(one).toHaveLength(1);
    expect(one[0].guide_id).toBe("A3");

    // At the cap already: a different pair adds none of its own.
    const second = await sentInvitation({ id: "iinv-2", email: "second@example.com" });
    await startResponses(d1, start({ invitation: second }), ["form"], ["A3", "A4"]);
    await startResponses(d1, start({ invitation: second }), ["form"], ["A5", "A6"]);
    const secondRespondent = await respondentRow("iinv-2");
    const two = await responseRows(secondRespondent.id);
    expect(two.map((row) => row.guide_id)).toEqual(["A3", "A4"]);
  });
});

describe("EBATT-713 Sprint 2 — response queries (case 11: amendment A4 guarded response INSERT)", () => {
  it("adds no response and leaves no live consent once the invitation is revoked", async () => {
    seedCohort();
    const found = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    await startResponses(d1, start({ invitation: found }), ["form"], ["A4"]);
    const respondent = await respondentRow();
    expect(await responseRows(respondent.id)).toHaveLength(1);
    expect((await consentRows(respondent.id)).filter((row) => row.superseded_at === null)).toHaveLength(1);

    db.exec("UPDATE interview_invitations SET status = 'revoked' WHERE id = 'iinv-1'");
    await startResponses(d1, start({ invitation: found }), ["form"], ["A3"]);

    const responses = await responseRows(respondent.id);
    expect(responses).toHaveLength(1);
    expect(responses[0].guide_id).toBe("A4");
    // The reload-to-404 state A4 describes: no live consent survives the unguarded supersede.
    await expect(getCurrentConsent(d1, respondent.id)).resolves.toBeNull();
  });
});

describe("EBATT-844 — markResponseAiMode (T1-T3, guarded form → ai)", () => {
  /** A started A4 response in `form`, the state the chat route's first turn sees. */
  async function startedResponseId(): Promise<string> {
    seedCohort();
    const found = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    await startResponses(d1, start({ invitation: found }), ["form", "ai"], ["A4"]);
    const respondent = await respondentRow();
    return (await responseRows(respondent.id))[0].id;
  }

  it("T1: one call flips a form response to ai and reports the change", async () => {
    const id = await startedResponseId();
    expect((await responseRows((await respondentRow()).id))[0].mode).toBe("form");

    await expect(markResponseAiMode(d1, id)).resolves.toBe(true);

    expect((await responseState(id)).mode).toBe("ai");
  });

  it("T2: a second call is a no-op that does not rewrite updated_at", async () => {
    const id = await startedResponseId();
    await expect(markResponseAiMode(d1, id)).resolves.toBe(true);

    db.exec(
      `UPDATE interview_responses SET updated_at = '2000-01-01 00:00:00' WHERE id = '${id}'`,
    );

    await expect(markResponseAiMode(d1, id)).resolves.toBe(false);

    const state = await responseState(id);
    expect(state.mode).toBe("ai");
    expect(state.updated_at).toBe("2000-01-01 00:00:00");
  });

  it("T3: an operator_entry row and an unknown id are both untouched no-ops", async () => {
    const id = await startedResponseId();
    db.exec(
      `UPDATE interview_responses
          SET mode = 'operator_entry', updated_at = '2000-01-01 00:00:00'
        WHERE id = '${id}'`,
    );

    await expect(markResponseAiMode(d1, id)).resolves.toBe(false);

    const state = await responseState(id);
    expect(state.mode).toBe("operator_entry");
    expect(state.updated_at).toBe("2000-01-01 00:00:00");

    await expect(markResponseAiMode(d1, "ires-does-not-exist")).resolves.toBe(false);
    expect((await responseState(id)).mode).toBe("operator_entry");
  });
});

describe("EBATT-851 Sprint 1 — markCopyEmailOutcome (T3, complete rows only)", () => {
  it("persists one outcome on every complete response and leaves an in-progress row untouched", async () => {
    seedCohort();
    const found = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    await startResponses(d1, start({ invitation: found }), ["form"], ["A3", "A4"]);
    const respondent = await respondentRow();

    // Only A4 is complete; A3 stays in progress and must keep all three columns NULL.
    db.exec(`
      UPDATE interview_responses
         SET status = 'complete', completion_basis = 'respondent_submitted',
             completed_at = '2026-03-05 10:00:00'
       WHERE respondent_id = '${respondent.id}' AND guide_id = 'A4';
    `);

    await expect(
      markCopyEmailOutcome(d1, respondent.id, { status: "sent", address: "invited@example.com" }),
    ).resolves.toBe(1);

    const rows = await responseRows(respondent.id);
    const a4 = rows.find((row) => row.guide_id === "A4")!;
    const a3 = rows.find((row) => row.guide_id === "A3")!;
    expect(a4.copy_email_status).toBe("sent");
    expect(a4.copy_email_address).toBe("invited@example.com");
    expect(a4.copy_email_at).not.toBeNull();
    expect(a3.copy_email_status).toBeNull();
    expect(a3.copy_email_address).toBeNull();
    expect(a3.copy_email_at).toBeNull();
  });

  it("writes the same outcome to both guides of one completed request", async () => {
    seedCohort();
    const found = await sentInvitation({ id: "iinv-1", email: "invited@example.com" });
    await startResponses(d1, start({ invitation: found }), ["form"], ["A3", "A4"]);
    const respondent = await respondentRow();
    await expect(completeInProgressResponses(d1, respondent.id)).resolves.toBe(2);

    await expect(
      markCopyEmailOutcome(d1, respondent.id, { status: "failed", address: null }),
    ).resolves.toBe(2);

    const rows = await responseRows(respondent.id);
    expect(rows.map((row) => row.copy_email_status)).toEqual(["failed", "failed"]);
    expect(rows.map((row) => row.copy_email_address)).toEqual([null, null]);
    expect(rows.every((row) => row.copy_email_at !== null)).toBe(true);
  });

  it("changes nothing for an unknown respondent and reports zero", async () => {
    seedCohort();
    await expect(
      markCopyEmailOutcome(d1, "irsp-does-not-exist", { status: "sent", address: "a@b.c" }),
    ).resolves.toBe(0);
  });
});
