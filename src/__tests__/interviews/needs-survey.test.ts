/**
 * EBATT-723 Sprint 2, SPEC §5 S2 cases 7-16 plus amendment A9's case 17 (plan §21.2):
 * `src/lib/interviews/needs-survey.ts` over real SQLite with `PRAGMA foreign_keys = ON` and BOTH
 * interview migrations applied, through the shared `node:sqlite` D1 adapter. The offer is derived on
 * every call, so every assertion reads the engine's rows, not a stored reason. Fixtures are
 * synthetic (`ra723-` ids, `e2e.invalid` addresses, "RA723 synthetic …" text).
 *
 * Every invitation scenario carries its own address: migration 0100's partial unique index allows at
 * most one non-revoked invitation per address (`idx_interview_invitations_live`).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";
import type { SurveyAccount } from "@/lib/interviews/respondent-access";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import {
  findOpenSurveyCohort,
  findSurveyRespondent,
  surveyAccountIds,
  surveyCohortKind,
  surveyOfferState,
  surveySource,
  withdrawSurvey,
} from "@/lib/interviews/needs-survey";

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];
let seq = 0;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-cohort-closed-at"));
  ({ db: d1, runs } = createSqliteD1(db));
  seq = 0;
});

afterEach(() => {
  db.close();
});

/** SQL literal for the synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

const USERS_COHORT = "ra723-cohort-users";
const VENDORS_COHORT = "ra723-cohort-vendors";

function seedCohort(
  id: string, kind: string, status = "open", guideId = "NS",
): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, status, created_by)
    VALUES (${lit(id)}, ${lit(kind)}, ${lit(guideId)}, 'RA723 synthetic cohort',
            ${lit(status)}, 'ra723-operator');
  `);
}

interface SeedConfirmation {
  checklistVersion?: string;
  consentTextVersion?: string;
  revokedAt?: string | null;
}

function seedConfirmation(cohortId: string, input: SeedConfirmation = {}): void {
  seq += 1;
  db.exec(`
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by, revoked_at)
    VALUES (${lit(`ra723-gate-${seq}`)}, ${lit(cohortId)},
            ${lit(input.checklistVersion ?? "NS-gate@1")},
            ${lit(input.consentTextVersion ?? INTERVIEW_ACTIVE_CONSENT_VERSION)}, '[]', 'ra723-operator',
            ${lit(input.revokedAt ?? null)});
  `);
}

function seedInvitation(cohortId: string, email: string, status: string): void {
  seq += 1;
  db.exec(`
    INSERT INTO interview_invitations (id, cohort_id, email, channel_role, status, created_by)
    VALUES (${lit(`ra723-inv-${seq}`)}, ${lit(cohortId)}, ${lit(email)}, 'installer',
            ${lit(status)}, 'ra723-operator');
  `);
}

interface SeedRespondent {
  id: string;
  source: string;
  cohortId: string;
  userId?: string | null;
  manufacturerUserId?: string | null;
  email?: string | null;
  status?: string;
}

function seedRespondent(input: SeedRespondent): void {
  db.exec(`
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, manufacturer_user_id, email, status)
    VALUES (${lit(input.id)}, NULL, ${lit(input.cohortId)}, ${lit(input.source)},
            ${lit(input.userId ?? null)}, ${lit(input.manufacturerUserId ?? null)},
            ${lit(input.email ?? null)}, ${lit(input.status ?? "active")});
  `);
}

function seedConsent(respondentId: string): void {
  db.exec(`
    INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
    VALUES ('ra723-con-1', ${lit(respondentId)}, ${lit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, '["form"]', 'self');
  `);
}

function seedResponse(respondentId: string): void {
  db.exec(`
    INSERT INTO interview_responses
      (id, respondent_id, kind, guide_id, bank_version, mode, status)
    VALUES ('ra723-resp-1', ${lit(respondentId)}, 'needs_survey', 'NS', 'NS@1', 'form', 'complete');
  `);
}

function seedAnswer(responseId: string, n: number): void {
  db.exec(`
    INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, answer_text, source)
    VALUES (${lit(`ra723-ans-${n}`)}, ${lit(responseId)}, 'NS.0${n}', 1, 'answered',
            'RA723 synthetic answer ${n}', 'form');
  `);
}

const user = (userId = "ra723-u-1", email = "ra723-u1@e2e.invalid"): SurveyAccount =>
  ({ audience: "user", userId, email });
const vendor = (
  manufacturerUserId = "ra723-v-1", email = "ra723-v1@e2e.invalid",
): SurveyAccount => ({ audience: "vendor", manufacturerUserId, email });

/** Opens the users cohort with a current NS gate. */
function seedConfirmedUsersCohort(): void {
  seedCohort(USERS_COHORT, "registration_users");
  seedConfirmation(USERS_COHORT);
}

describe("EBATT-723 Sprint 2 — needs-survey helpers (block 0)", () => {
  it("maps the user pool to the users cohort, source and bind pair", () => {
    expect(surveyCohortKind(user())).toBe("registration_users");
    expect(surveySource(user())).toBe("user_registration");
    expect(surveyAccountIds(user("ra723-u-1"))).toEqual(["ra723-u-1", null]);
  });

  it("maps the vendor pool to the vendors cohort, source and bind pair", () => {
    expect(surveyCohortKind(vendor())).toBe("registration_vendors");
    expect(surveySource(vendor())).toBe("vendor_registration");
    expect(surveyAccountIds(vendor("ra723-v-1"))).toEqual([null, "ra723-v-1"]);
  });
});

describe("EBATT-723 Sprint 2 — surveyOfferState (SPEC §5 S2 cases 7-14)", () => {
  it("case 7: with no open cohort and no marker the reason is no_open_cohort and the invitation is still read", async () => {
    await expect(surveyOfferState(d1, user())).resolves.toEqual({
      offer: false, reason: "no_open_cohort", cohort: null, respondent: null,
    });
    expect(runs.some((run) => run.sql.includes("interview_invitations"))).toBe(true);
  });

  it("case 8: an open cohort without a current gate is gate_unconfirmed", async () => {
    seedCohort(USERS_COHORT, "registration_users");

    const state = await surveyOfferState(d1, user());

    expect(state.offer).toBe(false);
    expect(state.reason).toBe("gate_unconfirmed");
    expect(state.cohort?.id).toBe(USERS_COHORT);
  });

  it("case 9: a current NS-gate@1 / active-consent confirmation offers the survey", async () => {
    seedConfirmedUsersCohort();

    const state = await surveyOfferState(d1, user());

    expect(state.offer).toBe(true);
    expect(state.reason).toBeNull();
    expect(state.cohort?.id).toBe(USERS_COHORT);
    expect(state.respondent).toBeNull();
  });

  it("case 10a: a revoked confirmation is gate_unconfirmed", async () => {
    seedCohort(USERS_COHORT, "registration_users");
    seedConfirmation(USERS_COHORT, { revokedAt: "2026-03-01 00:00:00" });

    expect((await surveyOfferState(d1, user())).reason).toBe("gate_unconfirmed");
  });

  it("case 10b: a confirmation citing NS-gate@2 is gate_unconfirmed", async () => {
    seedCohort(USERS_COHORT, "registration_users");
    seedConfirmation(USERS_COHORT, { checklistVersion: "NS-gate@2" });

    expect((await surveyOfferState(d1, user())).reason).toBe("gate_unconfirmed");
  });

  it("case 10c: a confirmation citing a non-active consent version (consent@1) is gate_unconfirmed", async () => {
    seedCohort(USERS_COHORT, "registration_users");
    seedConfirmation(USERS_COHORT, { consentTextVersion: "consent@1" });

    expect((await surveyOfferState(d1, user())).reason).toBe("gate_unconfirmed");
  });

  it("case 11 (A2): a sent invitation is invited", async () => {
    seedConfirmedUsersCohort();
    seedInvitation(USERS_COHORT, "ra723-sent@e2e.invalid", "sent");

    const state = await surveyOfferState(d1, user("ra723-u-sent", "ra723-sent@e2e.invalid"));

    expect(state.offer).toBe(false);
    expect(state.reason).toBe("invited");
    expect(state.cohort?.id).toBe(USERS_COHORT);
  });

  it("case 11b (A2): a withdrawn invitation is do_not_recontact", async () => {
    seedConfirmedUsersCohort();
    seedInvitation(USERS_COHORT, "ra723-dnr@e2e.invalid", "withdrawn");

    const state = await surveyOfferState(d1, user("ra723-u-dnr", "ra723-dnr@e2e.invalid"));

    expect(state.offer).toBe(false);
    expect(state.reason).toBe("do_not_recontact");
  });

  it("case 11c (A2): a revoked, draft or send_failed invitation does not stop the offer", async () => {
    seedConfirmedUsersCohort();
    const statuses = ["revoked", "draft", "send_failed"] as const;
    for (const [index, status] of statuses.entries()) {
      const email = `ra723-${status}@e2e.invalid`;
      seedInvitation(USERS_COHORT, email, status);
      const state = await surveyOfferState(d1, user(`ra723-u-${index}`, email));
      expect(state.offer, status).toBe(true);
      expect(state.reason, status).toBeNull();
    }
  });

  it("case 12: an active registration respondent is already_answered", async () => {
    seedConfirmedUsersCohort();
    seedRespondent({
      id: "ra723-rsp-active", source: "user_registration", cohortId: USERS_COHORT,
      userId: "ra723-u-12", email: "ra723-rsp-active@e2e.invalid",
    });

    const state = await surveyOfferState(d1, user("ra723-u-12"));

    expect(state.offer).toBe(false);
    expect(state.reason).toBe("already_answered");
    expect(state.respondent).toEqual({ id: "ra723-rsp-active", status: "active" });
  });

  it("case 12b: a tombstone that kept the account id is withdrawn", async () => {
    seedConfirmedUsersCohort();
    seedRespondent({
      id: "ra723-rsp-tombstone", source: "user_registration", cohortId: USERS_COHORT,
      userId: "ra723-u-12b", email: null, status: "withdrawn",
    });

    const state = await surveyOfferState(d1, user("ra723-u-12b"));

    expect(state.offer).toBe(false);
    expect(state.reason).toBe("withdrawn");
    expect(state.respondent).toEqual({ id: "ra723-rsp-tombstone", status: "withdrawn" });
  });

  it("case 13: each pool reads only its own cohort kind, source and id column", async () => {
    seedConfirmedUsersCohort();
    seedCohort(VENDORS_COHORT, "registration_vendors");
    seedConfirmation(VENDORS_COHORT);
    seedRespondent({
      id: "ra723-rsp-user-other", source: "user_registration", cohortId: USERS_COHORT,
      userId: "ra723-u-other", email: "ra723-v13@e2e.invalid",
    });
    seedRespondent({
      id: "ra723-rsp-vendor-other", source: "vendor_registration", cohortId: VENDORS_COHORT,
      manufacturerUserId: "ra723-v-other", email: "ra723-u13@e2e.invalid",
    });

    const vendorState = await surveyOfferState(d1, vendor("ra723-v13", "ra723-v13@e2e.invalid"));
    expect(vendorState.offer).toBe(true);
    expect(vendorState.cohort?.id).toBe(VENDORS_COHORT);
    expect(vendorState.respondent).toBeNull();

    const userState = await surveyOfferState(d1, user("ra723-u13", "ra723-u13@e2e.invalid"));
    expect(userState.offer).toBe(true);
    expect(userState.cohort?.id).toBe(USERS_COHORT);
    expect(userState.respondent).toBeNull();
  });

  it("case 14: an invitation-source respondent with the account's user id is ignored", async () => {
    seedConfirmedUsersCohort();
    seedRespondent({
      id: "ra723-rsp-invitation", source: "invitation", cohortId: USERS_COHORT,
      userId: "ra723-u-14", email: "ra723-u14@e2e.invalid",
    });

    const state = await surveyOfferState(d1, user("ra723-u-14"));

    expect(state.offer).toBe(true);
    expect(state.respondent).toBeNull();
  });
});

describe("EBATT-723 Sprint 2 — withdrawSurvey (SPEC §5 S2 case 15)", () => {
  it("case 15: withdraws through IC_S7's batch, removes the answers and leaves a tombstone", async () => {
    seedConfirmedUsersCohort();
    seedRespondent({
      id: "ra723-rsp-15", source: "user_registration", cohortId: USERS_COHORT,
      userId: "ra723-u-15", email: "ra723-rsp15@e2e.invalid",
    });
    seedConsent("ra723-rsp-15");
    seedResponse("ra723-rsp-15");
    seedAnswer("ra723-resp-1", 1);
    seedAnswer("ra723-resp-1", 2);
    seedAnswer("ra723-resp-1", 3);

    const outcome = await withdrawSurvey(d1, user("ra723-u-15"));

    expect(outcome.kind).toBe("withdrawn");
    if (outcome.kind !== "withdrawn") throw new Error(`expected withdrawn, got ${outcome.kind}`);
    expect(outcome.result.deleted.answers).toBe(3);
    expect(outcome.result.deleted.responses).toBe(1);
    expect(outcome.result.deleted.consents).toBe(1);

    const tombstone = await d1.prepare(
      "SELECT status, email, user_id FROM interview_respondents WHERE id = ?1",
    ).bind("ra723-rsp-15").first<{ status: string; email: string | null; user_id: string | null }>();
    expect(tombstone).toEqual({
      status: "withdrawn", email: null, user_id: "ra723-u-15",
    });

    const state = await surveyOfferState(d1, user("ra723-u-15"));
    expect(state.offer).toBe(false);
    expect(state.reason).toBe("withdrawn");
    expect(state.respondent).toEqual({ id: "ra723-rsp-15", status: "withdrawn" });
  });
});

describe("EBATT-723 Sprint 2 — withdrawSurvey guards (SPEC §5 S2 case 16)", () => {
  it("case 16: no respondent and a tombstone only are both not_found and write nothing", async () => {
    seedCohort(USERS_COHORT, "registration_users", "closed");

    await expect(withdrawSurvey(d1, user("ra723-u-nobody"))).resolves.toEqual({ kind: "not_found" });

    seedRespondent({
      id: "ra723-rsp-tombstone", source: "user_registration", cohortId: USERS_COHORT,
      userId: "ra723-u-tombstone", email: null, status: "withdrawn",
    });

    await expect(withdrawSurvey(d1, user("ra723-u-tombstone"))).resolves.toEqual({ kind: "not_found" });

    const writes = runs
      .map((run) => run.sql.trimStart())
      .filter((sql) => /^(INSERT|UPDATE|DELETE)\b/i.test(sql));
    expect(writes).toEqual([]);
  });
});

describe("EBATT-833 — D-2 read order (case 17)", () => {
  it("case 17a: invitation, then cohort, then respondent, then the gate", async () => {
    seedConfirmedUsersCohort();

    await surveyOfferState(d1, user());

    const order = [
      "interview_invitations",
      "interview_cohorts",
      "interview_respondents",
      "interview_gate_confirmations",
    ].map((table) => runs.findIndex((run) => run.sql.includes(`FROM ${table}`)));
    expect(order, `statement order: ${JSON.stringify(runs.map((run) => run.sql))}`).toEqual(
      [...order].sort((a, b) => a - b),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
  });

  it("case 17b: a sent marker on a closed cohort is invited with no cohort", async () => {
    seedCohort(USERS_COHORT, "registration_users", "closed");
    seedInvitation(USERS_COHORT, "ra723-used@e2e.invalid", "sent");

    const state = await surveyOfferState(d1, user("ra723-u-17b", "ra723-used@e2e.invalid"));

    expect(state).toEqual({
      offer: false,
      reason: "invited",
      cohort: null,
      respondent: null,
    });
  });

  it("case 17c: a withdrawn marker on a closed cohort is do_not_recontact", async () => {
    seedCohort(USERS_COHORT, "registration_users", "closed");
    seedInvitation(USERS_COHORT, "ra723-dnr17@e2e.invalid", "withdrawn");

    const state = await surveyOfferState(d1, user("ra723-u-17c", "ra723-dnr17@e2e.invalid"));

    expect(state).toEqual({
      offer: false,
      reason: "do_not_recontact",
      cohort: null,
      respondent: null,
    });
    expect(runs.some((run) => run.sql.includes("interview_invitations"))).toBe(true);
  });

  it("case 17d: with no open cohort and no marker the answer stays withdrawable", async () => {
    seedCohort(USERS_COHORT, "registration_users", "closed");
    seedRespondent({
      id: "ra723-rsp-17", source: "user_registration", cohortId: USERS_COHORT,
      userId: "ra723-u-17", email: "ra723-rsp17@e2e.invalid",
    });

    const state = await surveyOfferState(d1, user("ra723-u-17"));

    expect(runs.some((run) => run.sql.includes("interview_invitations"))).toBe(true);
    expect(runs.some((run) => run.sql.includes("interview_respondents"))).toBe(true);
    expect(state).toEqual({
      offer: false,
      reason: "no_open_cohort",
      cohort: null,
      respondent: { id: "ra723-rsp-17", status: "active" },
    });
  });

  it("case 17e: findOpenSurveyCohort and findSurveyRespondent are the exported reads", async () => {
    seedCohort(USERS_COHORT, "registration_users");

    await expect(findOpenSurveyCohort(d1, user())).resolves.toMatchObject({ id: USERS_COHORT });
    await expect(findSurveyRespondent(d1, user())).resolves.toBeNull();
  });
});
