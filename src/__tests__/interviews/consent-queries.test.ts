/**
 * EBATT-713 Sprint 2 cases 1-4 plus amendment A4 (SPEC §5, plan Phase 2.3):
 * `src/lib/interviews/consent-queries.ts` over real SQLite. Migration 0100 is applied to `:memory:`
 * through the shared adapter in `helpers/sqlite-d1.ts`, whose `meta.changes` is the engine's own
 * count and whose `runs` log records every execution, so the guarded INSERT's 0-row outcome after a
 * revocation is read from the engine, not from a mock.
 *
 * Seeding follows the same shape as the Sprint 1 file: cohort, one `sent` invitation, and the
 * respondent row through the shipped `upsertRespondentStatement`. Does NOT prove: the batch's
 * transaction semantics (response-queries.test.ts case 8) or workerd behaviour (Sprint 5's probe).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";
import {
  getCurrentConsent,
  isConsentCurrent,
  renewConsentStatements,
  RESPONDENT_MODES_ON_OFFER,
} from "@/lib/interviews/consent-queries";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import {
  upsertRespondentStatement,
  type RespondentInvitation,
  type RespondentStart,
} from "@/lib/interviews/respondent-access";
import type { InterviewConsent } from "@/lib/interviews/response-types";

interface ConsentRow {
  id: string;
  respondent_id: string;
  consent_text_version: string;
  modes_json: string;
  method: string;
  recorded_by: string | null;
  accepted_at: string;
  superseded_at: string | null;
  notice_given_method: string | null;
  notice_given_at: string | null;
}

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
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

/** The fixture respondent through the shipped Sprint 1 statement. */
async function seedRespondent(): Promise<void> {
  await upsertRespondentStatement(d1, start()).run();
}

async function respondentId(invitationId = "iinv-1"): Promise<string> {
  const row = await d1
    .prepare("SELECT id FROM interview_respondents WHERE invitation_id = ?1")
    .bind(invitationId)
    .first<{ id: string }>();
  if (!row) throw new Error(`no respondent row for ${invitationId}`);
  return row.id;
}

async function consentRows(id: string): Promise<ConsentRow[]> {
  const { results } = await d1
    .prepare("SELECT * FROM interview_consents WHERE respondent_id = ?1 ORDER BY rowid")
    .bind(id)
    .all<ConsentRow>();
  return results ?? [];
}

/** A pure consent value for the `isConsentCurrent` cases; never a stored row. */
function consent(over: Partial<InterviewConsent> = {}): InterviewConsent {
  return {
    id: "icons-pure",
    respondentId: "irsp-pure",
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    modes: ["form"],
    method: "self",
    recordedBy: null,
    acceptedAt: "2026-01-01 00:00:00",
    supersededAt: null,
    noticeGivenMethod: null,
    noticeGivenAt: null,
    ...over,
  };
}

describe("EBATT-713 Sprint 2 — consent queries (case 1: getCurrentConsent)", () => {
  it("returns the newest unsuperseded row, the later insert on a same-second tie, and null when none is live", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-1", email: "invited@example.com" });
    await seedRespondent();
    const id = await respondentId();

    // No row at all reads as null, not as an error.
    await expect(getCurrentConsent(d1, id)).resolves.toBeNull();

    // Two live rows with the same accepted_at: rowid DESC picks the later insert (§4.3).
    db.exec(`
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, accepted_at)
      VALUES ('icons-old', '${id}', 'consent@0', '["form"]', 'self', '2026-02-03 04:05:06');
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, accepted_at)
      VALUES ('icons-tie', '${id}', '${INTERVIEW_ACTIVE_CONSENT_VERSION}', '["form"]', 'self',
              '2026-02-03 04:05:06');
    `);

    const current = await getCurrentConsent(d1, id);
    expect(current).toEqual({
      id: "icons-tie",
      respondentId: id,
      consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
      modes: ["form"],
      method: "self",
      recordedBy: null,
      acceptedAt: "2026-02-03 04:05:06",
      supersededAt: null,
      noticeGivenMethod: null,
      noticeGivenAt: null,
    });

    // Every row superseded reads as null: the store is append-only, never deleted.
    db.exec(`UPDATE interview_consents SET superseded_at = '2026-02-04 00:00:00' WHERE respondent_id = '${id}'`);
    await expect(getCurrentConsent(d1, id)).resolves.toBeNull();
  });

  it("returns the stored notice method and date for an operator row and null/null for a self row", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-1", email: "invited@example.com" });
    await seedRespondent();
    const id = await respondentId();

    db.exec(`
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, accepted_at,
         notice_given_method, notice_given_at)
      VALUES ('icons-operator', '${id}', '${INTERVIEW_ACTIVE_CONSENT_VERSION}', '[]',
              'operator_attested', '2026-12-01 00:00:00', 'read_aloud', '2026-12-01');
    `);

    const operator = await getCurrentConsent(d1, id);
    expect(operator?.method).toBe("operator_attested");
    expect(operator?.noticeGivenMethod).toBe("read_aloud");
    expect(operator?.noticeGivenAt).toBe("2026-12-01");

    // A later self row supersedes it: the new row has no notice details, so they read null.
    db.exec("UPDATE interview_consents SET superseded_at = '2026-12-02 00:00:00' WHERE respondent_id = '" + id + "'");
    db.exec(`
      INSERT INTO interview_consents
        (id, respondent_id, consent_text_version, modes_json, method, accepted_at)
      VALUES ('icons-self', '${id}', '${INTERVIEW_ACTIVE_CONSENT_VERSION}', '["form"]', 'self',
              '2026-12-02 00:00:00');
    `);
    const self = await getCurrentConsent(d1, id);
    expect(self?.method).toBe("self");
    expect(self?.noticeGivenMethod).toBeNull();
    expect(self?.noticeGivenAt).toBeNull();
  });
});

describe("EBATT-713 Sprint 2 — consent queries (case 2: isConsentCurrent)", () => {
  it("is false for null, another version or a superseded row, true for the live active version", () => {
    expect(isConsentCurrent(null)).toBe(false);
    expect(isConsentCurrent(consent({ consentTextVersion: "consent@0" }))).toBe(false);
    expect(isConsentCurrent(consent({ supersededAt: "2026-01-02 00:00:00" }))).toBe(false);
    expect(isConsentCurrent(consent())).toBe(true);
  });
});

describe("EBATT-713 Sprint 2 — consent queries (case 3-4: renewal and modes on offer)", () => {
  it("leaves exactly one live row after two renewals and keeps the earlier row's data", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-1", email: "invited@example.com" });
    await seedRespondent();
    const id = await respondentId();

    await d1.batch(renewConsentStatements(d1, "iinv-1", ["form"]));
    const [first] = await consentRows(id);
    expect(first.id).toMatch(/^icons_[0-9a-f-]{36}$/);
    expect(first.consent_text_version).toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
    expect(first.superseded_at).toBeNull();

    await d1.batch(renewConsentStatements(d1, "iinv-1", ["form"]));
    const rows = await consentRows(id);
    expect(rows).toHaveLength(2);

    const live = rows.filter((row) => row.superseded_at === null);
    expect(live).toHaveLength(1);
    expect(live[0].id).not.toBe(first.id);
    expect(live[0].consent_text_version).toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
    expect(JSON.parse(live[0].modes_json)).toEqual(["form"]);
    expect(live[0].method).toBe("self");
    expect(live[0].recorded_by).toBeNull();

    // The earlier row keeps its version, modes, method and acceptance stamp; only superseded_at moved.
    const earlier = rows.find((row) => row.id === first.id)!;
    expect(earlier.consent_text_version).toBe(first.consent_text_version);
    expect(earlier.modes_json).toBe(first.modes_json);
    expect(earlier.method).toBe(first.method);
    expect(earlier.accepted_at).toBe(first.accepted_at);
    expect(earlier.superseded_at).toBeTruthy();

    const current = await getCurrentConsent(d1, id);
    expect(current?.id).toBe(live[0].id);
  });

  it("offers the form and upload modes (EBATT-727 Sprint 6)", () => {
    expect(RESPONDENT_MODES_ON_OFFER).toEqual(["form", "upload"]);
  });
});

describe("EBATT-713 Sprint 2 — consent queries (amendment A4: the guarded INSERT)", () => {
  it("writes no consent once the invitation is revoked and leaves no live row", async () => {
    seedCohort();
    seedInvitation({ id: "iinv-1", email: "invited@example.com" });
    await seedRespondent();
    const id = await respondentId();

    await d1.batch(renewConsentStatements(d1, "iinv-1", ["form"]));
    const before = await consentRows(id);
    expect(before).toHaveLength(1);
    expect(before[0].superseded_at).toBeNull();

    db.exec("UPDATE interview_invitations SET status = 'revoked' WHERE id = 'iinv-1'");
    const mark = runs.length;
    await d1.batch(renewConsentStatements(d1, "iinv-1", ["form"]));

    // Both statements ran; the INSERT is the guarded one and wrote nothing.
    const executed = runs.slice(mark);
    expect(executed).toHaveLength(2);
    expect(executed[0].sql).toContain("UPDATE interview_consents");
    expect(executed[1].sql).toContain("INSERT INTO interview_consents");
    const attemptedId = executed[1].args[0] as string;

    const after = await consentRows(id);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    expect(after.every((row) => row.id !== attemptedId)).toBe(true);
    // The unguarded supersede ran: the old row is no longer live, which is what makes the route's
    // reload answer 404 (A4) instead of 201 with nothing stored.
    expect(after[0].superseded_at).toBeTruthy();
    await expect(getCurrentConsent(d1, id)).resolves.toBeNull();
  });
});
