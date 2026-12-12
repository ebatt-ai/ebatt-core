/**
 * EBATT-713 Sprint 4 cases 1-5 (SPEC §5, plan Phase 4.3): `respondent-state.ts` and `meView` over
 * real SQLite through the Sprint 1 adapter, with the shipped `startResponses`, `recordFormAnswer`
 * and `completeInProgressResponses` writing the rows. The seed helpers are copied from
 * `response-queries.test.ts` (that file is not edited; plan Phase 4.3).
 *
 * Proves: the stage table with no respondent row, the question allow-list (id, order, rev, text,
 * core and nothing else), the answer entry with its resolved `guideId`, `remaining`/`total` from
 * Sprint 3 (A8 verbatim), the tag/goal/`aiSummary`/source-seq leak guards, `answers: []` and
 * `completedAt` after completion, and the draft legal status with the seven sector options.
 *
 * Does NOT prove: the route wiring (case 6-9 in interviews-me-route.test.ts) or workerd's D1
 * behaviour (Sprint 5's probe).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";
import { recordFormAnswer } from "@/lib/interviews/answer-writer";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import {
  findSentInvitation,
  type RespondentInvitation,
  type RespondentStart,
} from "@/lib/interviews/respondent-access";
import { loadRespondentState, meView } from "@/lib/interviews/respondent-state";
import {
  completeInProgressResponses,
  markCopyEmailOutcome,
  startResponses,
} from "@/lib/interviews/response-queries";

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-copy-email-outcome"));
  db.exec(migrationSql("interview-consent-notice-given"));
  ({ db: d1 } = createSqliteD1(db));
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

/** A sent invitation, an A4 start and one answered question; the shape cases 2-4 build on. */
async function startedA4(): Promise<RespondentInvitation> {
  seedCohort();
  const invitation = await sentInvitation({
    id: "iinv-1",
    email: "invited@example.com",
    personName: "Pat Example",
    organisationName: "Example Ltd",
  });
  await startResponses(d1, start({ invitation }), ["form"], ["A4"]);
  return invitation;
}

const ANSWER_TEXT = "RA-713 answer 01";

describe("EBATT-713 Sprint 4 — respondent state (cases 1-5)", () => {
  it("case 1: an invitation with no respondent row gives the consent stage and no guides", async () => {
    seedCohort();
    const invitation = await sentInvitation({
      id: "iinv-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
    });

    const state = await loadRespondentState(d1, invitation);

    expect(state.respondent).toBeNull();
    expect(state.consent).toBeNull();
    expect(state.responses).toEqual([]);
    expect(state.pinned).toEqual([]);
    expect(state.answers).toEqual([]);
    expect(state.stage).toBe("consent");

    const view = meView(state);
    expect(view.guides).toEqual([]);
    expect(view.profile.organisationName).toBe("Example Ltd");
  });

  it("case 2: an answered A4 shows 12 allow-listed questions, the answer and 11 remaining", async () => {
    const invitation = await startedA4();
    const started = await loadRespondentState(d1, invitation);
    expect(started.stage).toBe("answering");

    const outcome = await recordFormAnswer(d1, started.pinned, {
      questionId: "A4.01",
      disposition: "answered",
      answerText: ANSWER_TEXT,
    });
    expect(outcome).toEqual({ kind: "recorded", responseIds: [started.pinned[0].responseId] });

    const view = meView(await loadRespondentState(d1, invitation));

    expect(view.stage).toBe("answering");
    expect(view.guides).toHaveLength(1);
    expect(view.guides[0].guideId).toBe("A4");
    expect(view.guides[0].bankVersion).toBe("A4@2");
    expect(view.guides[0].questions).toHaveLength(12);
    expect(Object.keys(view.guides[0].questions[0]).sort()).toEqual([
      "core", "id", "order", "rev", "text",
    ]);
    expect(view.answers).toHaveLength(1);
    expect(view.answers[0]).toMatchObject({
      questionId: "A4.01",
      guideId: "A4",
      disposition: "answered",
      answerText: ANSWER_TEXT,
    });
    expect(view.progress.total).toBe(12);
    expect(view.progress.remaining).toHaveLength(11);
    expect(view.progress.remaining).not.toContain("A4.01");
  });

  it("case 3: the serialised view carries no tag, goal, aiSummary or source seq", async () => {
    const invitation = await startedA4();
    const started = await loadRespondentState(d1, invitation);
    await recordFormAnswer(d1, started.pinned, {
      questionId: "A4.01",
      disposition: "answered",
      answerText: ANSWER_TEXT,
    });

    const view = meView(await loadRespondentState(d1, invitation));
    const serialised = JSON.stringify(view);

    expect(serialised).not.toMatch(/\bH\d+\b/);
    expect(serialised).not.toMatch(/\bK\d+\b/);
    expect(serialised).not.toMatch(/OD-\d+/);
    expect(Object.keys(view.guides[0]).sort()).toEqual([
      "bankVersion", "guideId", "questions", "status",
    ]);
    expect(Object.keys(view.answers[0]).sort()).toEqual([
      "answerText", "disposition", "guideId", "questionId", "structured", "updatedAt",
    ]);
    for (const key of ["tags", "goals", "aiSummary", "sourceMessageSeqs"]) {
      expect(serialised).not.toContain(`"${key}"`);
    }
  });

  it("case 4: completion empties answers, stamps completedAt and hides the answer text", async () => {
    const invitation = await startedA4();
    const started = await loadRespondentState(d1, invitation);
    await recordFormAnswer(d1, started.pinned, {
      questionId: "A4.01",
      disposition: "answered",
      answerText: ANSWER_TEXT,
    });
    const respondent = started.respondent;
    if (respondent === null) throw new Error("expected a respondent row after startResponses");

    const changed = await completeInProgressResponses(d1, respondent.id);
    expect(changed).toBe(1);

    const view = meView(await loadRespondentState(d1, invitation));

    expect(view.stage).toBe("complete");
    expect(view.answers).toEqual([]);
    expect(typeof view.completedAt).toBe("string");
    expect(JSON.stringify(view)).not.toContain(ANSWER_TEXT);
  });

  it("T14: the combined view hides the copy outcome before complete", async () => {
    seedCohort();
    const invitation = await sentInvitation({
      id: "iinv-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
    });

    const consent = meView(await loadRespondentState(d1, invitation));
    expect(consent.stage).toBe("consent");
    expect(consent.copyEmail).toBeNull();

    await startResponses(d1, start({ invitation }), ["form"], ["A4"]);
    const answering = meView(await loadRespondentState(d1, invitation));
    expect(answering.stage).toBe("answering");
    expect(answering.copyEmail).toBeNull();
  });

  it("T15: the view reports the stored copy outcome, and null before any attempt", async () => {
    const invitation = await startedA4();
    const started = await loadRespondentState(d1, invitation);
    const respondent = started.respondent;
    if (respondent === null) throw new Error("expected a respondent row after startResponses");
    await completeInProgressResponses(d1, respondent.id);

    const unmarked = meView(await loadRespondentState(d1, invitation));
    expect(unmarked.stage).toBe("complete");
    expect(unmarked.copyEmail).toBeNull();

    await markCopyEmailOutcome(d1, respondent.id, {
      status: "sent", address: "invited@example.com",
    });
    const sent = meView(await loadRespondentState(d1, invitation));
    expect(sent.copyEmail).toEqual({ status: "sent", address: "invited@example.com" });

    await markCopyEmailOutcome(d1, respondent.id, { status: "failed", address: null });
    const failed = meView(await loadRespondentState(d1, invitation));
    expect(failed.copyEmail).toEqual({ status: "failed", address: null });
  });

  it("EBATT-855 T12: meView reports completionRewardCredits null at every stage", async () => {
    seedCohort();
    const invitation = await sentInvitation({
      id: "iinv-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
    });

    const consent = meView(await loadRespondentState(d1, invitation));
    expect(consent.stage).toBe("consent");
    expect(consent.completionRewardCredits).toBeNull();

    await startResponses(d1, start({ invitation }), ["form"], ["A4"]);
    const answering = meView(await loadRespondentState(d1, invitation));
    expect(answering.stage).toBe("answering");
    expect(answering.completionRewardCredits).toBeNull();

    const started = await loadRespondentState(d1, invitation);
    const respondent = started.respondent;
    if (respondent === null) throw new Error("expected a respondent row after startResponses");
    await completeInProgressResponses(d1, respondent.id);

    const complete = meView(await loadRespondentState(d1, invitation));
    expect(complete.stage).toBe("complete");
    expect(complete.completionRewardCredits).toBeNull();
  });

  it("case 5: the notice is the active approved version, form and upload on offer, and seven sector options", async () => {
    const invitation = await startedA4();

    const view = meView(await loadRespondentState(d1, invitation));

    expect(view.consent.text.version).toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
    expect(view.consent.text.version).toBe("consent@4");
    expect(view.consent.text.legalStatus).toBe("approved");
    expect(view.consent.accepted).toMatchObject({
      version: INTERVIEW_ACTIVE_CONSENT_VERSION, modes: ["form"],
    });
    expect(view.consent.current).toBe(true);
    expect(view.modesOnOffer).toEqual(["form", "upload"]);
    expect(view.sectors.options).toHaveLength(7);
    expect(view.sectors.picked).toEqual(["solar_hybrid"]);
    expect(view.sectors.other).toBeNull();

    // A row stored against the previous notice is no longer current; no row is rewritten.
    db.exec(`UPDATE interview_consents SET consent_text_version = 'consent@1' WHERE superseded_at IS NULL`);
    const previous = meView(await loadRespondentState(d1, invitation));
    expect(previous.consent.text.version).toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
    expect(previous.consent.current).toBe(false);
    expect(previous.stage).toBe("consent");
  });
});
