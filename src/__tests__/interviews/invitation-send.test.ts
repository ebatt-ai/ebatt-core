/**
 * EBATT-707 Sprint 2: src/lib/interviews/invitation-send.ts over real SQLite (SPEC §5 Sprint 2
 * cases 1-11 and 16, amendment A2's null-email branch and A3(ii)'s finalise throw). Applies
 * migration 0100 to `:memory:` through the in-test D1 adapter of invitation-queries.test.ts, which
 * reports the engine's real `meta.changes`; the Resend sender is mocked at the module boundary, so
 * the real claim SQL (partial index, gate subquery, `UPDATE … RETURNING`) runs on a real engine.
 *
 * `overrideFirst` exists only for A2's defensive branch: `WHERE email IS NOT NULL` makes a
 * claimed null-email row unreachable through SQL, so the claim statement's returned row is
 * substituted once. `runs` records every executed statement, proving the claim is one statement.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { confirmGate, revokeGate } from "@/lib/interviews/gate-queries";
import { currentGateChecklist, currentGateVersions } from "@/lib/interviews/gate-rules";
import {
  SEND_CLAIM_STALE_MINUTES, claimInvitation, sendInvitation, type SendContext,
} from "@/lib/interviews/invitation-send";

const resend = vi.hoisted(() => ({ sendResendEmail: vi.fn() }));
vi.mock("@/lib/comms/resend", () => ({ sendResendEmail: resend.sendResendEmail }));

type Row = Record<string, unknown>;
type Meta = Record<string, unknown>;

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");

/** The migration by suffix: an A1 renumber is a rename, not an edit to this file. */
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql0100 = migration("interview-capture-core");

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

interface RunLog { sql: string; args: unknown[] }
interface Override { fragment: string; row: Row }

interface Adapter {
  db: D1Database;
  runs: RunLog[];
  setBeforeRun(hook: (sql: string) => void): void;
  overrideFirst(fragment: string, row: Row): void;
}

/** D1Database-shaped adapter over node:sqlite, with a per-statement hook and a one-shot row override. */
function adapter(handle: SqliteDb): Adapter {
  const runs: RunLog[] = [];
  const overrides: Override[] = [];
  let beforeRun: (sql: string) => void = () => {};
  const takeOverride = (query: string): Row | undefined => {
    const index = overrides.findIndex((override) => query.includes(override.fragment));
    return index === -1 ? undefined : overrides.splice(index, 1)[0].row;
  };
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => ((args = bindable(values)), statement),
      all: async () => {
        runs.push({ sql: query, args });
        const override = takeOverride(query);
        if (override) return { results: [override], success: true, meta: emptyMeta() };
        return { results: widened.all(...args), success: true, meta: emptyMeta() };
      },
      first: async () => {
        runs.push({ sql: query, args });
        return takeOverride(query) ?? widened.all(...args)[0] ?? null;
      },
      run: async () => {
        beforeRun(query);
        runs.push({ sql: query, args });
        const { changes } = widened.run(...args);
        return { results: [], success: true, meta: emptyMeta(Number(changes)) };
      },
    };
    return statement;
  };
  return {
    db: { prepare } as unknown as D1Database,
    runs,
    setBeforeRun: (hook) => { beforeRun = hook; },
    overrideFirst: (fragment, row) => { overrides.push({ fragment, row }); },
  };
}

let db: SqliteDb;
let d1: D1Database;
let harness: Adapter;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql0100);
  harness = adapter(db);
  d1 = harness.db;
  resend.sendResendEmail.mockReset();
  resend.sendResendEmail.mockResolvedValue(true);
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  db.close();
  vi.restoreAllMocks();
});

const ctx: SendContext = { apiKey: "test-key", fromEmail: "from@ebatt.ai", sentBy: "u-op-1" };

const seedCohort = (id: string, kind = "invited", guideId = "A4", status = "open"): void => {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, status, created_by)
    VALUES ('${id}', '${kind}', '${guideId}', 'Seeded ${id}', '${status}', 'u-operator-1');
  `);
};

const seedInvitation = (
  id: string, cohortId: string, email: string | null, status = "draft", sendAttempts = 0,
  claimedAtSql: string | null = null,
): void => {
  const emailSql = email === null ? "NULL" : `'${email}'`;
  const claimedSql = claimedAtSql === null ? "NULL" : claimedAtSql;
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, channel_role, status, send_attempts, claimed_at, created_by)
    VALUES ('${id}', '${cohortId}', ${emailSql}, 'Ada', 'installer', '${status}', ${sendAttempts}, ${claimedSql}, 'u-operator-1');
  `);
};

/** Confirms the cohort's gate at the current versions, using the real checklist (not hard-coded ids). */
const confirmCurrent = async (cohortId: string, guideId: "A4" = "A4") => {
  const outcome = await confirmGate(d1, {
    cohortId,
    ...currentGateVersions(guideId),
    itemIds: [...currentGateChecklist(guideId).itemIds],
    confirmedBy: "u-owner-1",
  });
  if (outcome.kind !== "confirmed") throw new Error(`expected confirmed, got ${outcome.kind}`);
  return outcome.confirmation;
};

const invitationRow = async (id: string): Promise<Row | null> =>
  d1.prepare("SELECT * FROM interview_invitations WHERE id = ?").bind(id).first<Row>();

describe("invitation-send (EBATT-707)", () => {
  it("1: no confirmation refuses with never_confirmed and leaves the draft untouched (case 1)", async () => {
    seedCohort("icoh_send_1");
    seedInvitation("iinv_send_1", "icoh_send_1", "one@example.com");
    const outcome = await sendInvitation(d1, "iinv_send_1", ctx);
    expect(outcome).toEqual({ kind: "refused", code: "gate_unconfirmed", gateReason: "never_confirmed" });
    const row = await invitationRow("iinv_send_1");
    expect(row?.status).toBe("draft");
    expect(row?.gate_confirmation_id).toBeNull();
    expect(row?.send_attempts).toBe(0);
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("2: a revoked confirmation refuses with revoked and sends nothing (case 2)", async () => {
    seedCohort("icoh_send_2");
    seedInvitation("iinv_send_2", "icoh_send_2", "two@example.com");
    await confirmCurrent("icoh_send_2");
    await revokeGate(d1, { cohortId: "icoh_send_2", revokedBy: "u-owner-1", reason: "test" });
    const outcome = await sendInvitation(d1, "iinv_send_2", ctx);
    expect(outcome).toEqual({ kind: "refused", code: "gate_unconfirmed", gateReason: "revoked" });
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("3: a stale consent version refuses with consent_text_changed (case 3)", async () => {
    seedCohort("icoh_send_3");
    seedInvitation("iinv_send_3", "icoh_send_3", "three@example.com");
    const versions = currentGateVersions("A4");
    db.exec(`
      INSERT INTO interview_gate_confirmations
        (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
      VALUES ('igc_stale_3', 'icoh_send_3', '${versions.checklistVersion}', 'consent@0', '[]', 'u-owner-1');
    `);
    const outcome = await sendInvitation(d1, "iinv_send_3", ctx);
    expect(outcome).toEqual({
      kind: "refused", code: "gate_unconfirmed", gateReason: "consent_text_changed",
    });
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("4: a true send stores sent with sent_at, sent_by and the cited confirmation (case 4)", async () => {
    seedCohort("icoh_send_4");
    seedInvitation("iinv_send_4", "icoh_send_4", "four@example.com");
    const confirmation = await confirmCurrent("icoh_send_4");
    const outcome = await sendInvitation(d1, "iinv_send_4", ctx);
    if (outcome.kind !== "attempted") throw new Error(`expected attempted, got ${outcome.kind}`);
    expect(outcome.emailSent).toBe(true);
    expect(outcome.invitation.status).toBe("sent");
    const row = await invitationRow("iinv_send_4");
    expect(row?.status).toBe("sent");
    expect(row?.sent_at).not.toBeNull();
    expect(row?.sent_by).toBe("u-op-1");
    expect(row?.gate_confirmation_id).toBe(confirmation.id);
    expect(row?.send_attempts).toBe(1);
    expect(resend.sendResendEmail).toHaveBeenCalledTimes(1);
  });

  it("5: a false send stores send_failed and a retry succeeds with attempt 2 (case 5)", async () => {
    seedCohort("icoh_send_5");
    seedInvitation("iinv_send_5", "icoh_send_5", "five@example.com");
    const confirmation = await confirmCurrent("icoh_send_5");
    resend.sendResendEmail.mockResolvedValue(false);
    const failed = await sendInvitation(d1, "iinv_send_5", ctx);
    if (failed.kind !== "attempted") throw new Error(`expected attempted, got ${failed.kind}`);
    expect(failed.emailSent).toBe(false);
    const failedRow = await invitationRow("iinv_send_5");
    expect(failedRow?.status).toBe("send_failed");
    expect(failedRow?.sent_at).toBeNull();
    expect(failedRow?.gate_confirmation_id).toBe(confirmation.id);

    resend.sendResendEmail.mockResolvedValue(true);
    const retried = await sendInvitation(d1, "iinv_send_5", ctx);
    if (retried.kind !== "attempted") throw new Error(`expected attempted, got ${retried.kind}`);
    expect(retried.emailSent).toBe(true);
    const retriedRow = await invitationRow("iinv_send_5");
    expect(retriedRow?.status).toBe("sent");
    expect(retriedRow?.send_attempts).toBe(2);
  });

  it("6: a sent row is not sendable again (case 6)", async () => {
    seedCohort("icoh_send_6");
    seedInvitation("iinv_send_6", "icoh_send_6", "six@example.com", "sent");
    const outcome = await sendInvitation(d1, "iinv_send_6", ctx);
    expect(outcome).toEqual({ kind: "refused", code: "invitation_already_sent", gateReason: null });
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("7: a fresh sending row is refused; an 11-minute-old claim is reclaimed (case 7)", async () => {
    seedCohort("icoh_send_7");
    await confirmCurrent("icoh_send_7");
    seedInvitation("iinv_send_7a", "icoh_send_7", "fresh@example.com", "sending", 1, "datetime('now')");
    expect(await sendInvitation(d1, "iinv_send_7a", ctx)).toEqual({
      kind: "refused", code: "send_in_progress", gateReason: null,
    });

    seedInvitation("iinv_send_7b", "icoh_send_7", "stale@example.com", "sending", 1, "datetime('now', '-11 minutes')");
    const reclaimed = await sendInvitation(d1, "iinv_send_7b", ctx);
    if (reclaimed.kind !== "attempted") throw new Error(`expected attempted, got ${reclaimed.kind}`);
    const row = await invitationRow("iinv_send_7b");
    expect(row?.status).toBe("sent");
    expect(row?.send_attempts).toBe(2);
  });

  it("8: revoked, withdrawn and unknown invitations are refused (case 8)", async () => {
    seedCohort("icoh_send_8");
    seedInvitation("iinv_send_8a", "icoh_send_8", "revoked@example.com", "revoked");
    seedInvitation("iinv_send_8b", "icoh_send_8", "withdrawn@example.com", "withdrawn");
    expect(await sendInvitation(d1, "iinv_send_8a", ctx)).toEqual({
      kind: "refused", code: "invitation_not_sendable", gateReason: null,
    });
    expect(await sendInvitation(d1, "iinv_send_8b", ctx)).toEqual({
      kind: "refused", code: "invitation_not_sendable", gateReason: null,
    });
    expect(await sendInvitation(d1, "iinv_unknown", ctx)).toEqual({
      kind: "refused", code: "invitation_not_found", gateReason: null,
    });
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("9: a closed cohort is refused even with a current confirmation (case 9)", async () => {
    seedCohort("icoh_send_9");
    seedInvitation("iinv_send_9", "icoh_send_9", "closed@example.com");
    await confirmCurrent("icoh_send_9");
    db.exec("UPDATE interview_cohorts SET status = 'closed' WHERE id = 'icoh_send_9'");
    expect(await sendInvitation(d1, "iinv_send_9", ctx)).toEqual({
      kind: "refused", code: "cohort_closed", gateReason: null,
    });
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("10: a revoke during the send survives the finalise and the send is still reported (case 10)", async () => {
    seedCohort("icoh_send_10");
    seedInvitation("iinv_send_10", "icoh_send_10", "mid@example.com");
    await confirmCurrent("icoh_send_10");
    resend.sendResendEmail.mockImplementation(async () => {
      db.exec("UPDATE interview_invitations SET status = 'revoked' WHERE id = 'iinv_send_10'");
      return true;
    });
    const outcome = await sendInvitation(d1, "iinv_send_10", ctx);
    if (outcome.kind !== "attempted") throw new Error(`expected attempted, got ${outcome.kind}`);
    expect(outcome.emailSent).toBe(true);
    expect(outcome.invitation.status).toBe("revoked");
    expect((await invitationRow("iinv_send_10"))?.status).toBe("revoked");
  });

  it("11: a second claim on a fresh sending row is send_in_progress (case 11)", async () => {
    seedCohort("icoh_send_11");
    seedInvitation("iinv_send_11", "icoh_send_11", "twice@example.com");
    await confirmCurrent("icoh_send_11");
    const first = await claimInvitation(d1, "iinv_send_11");
    expect(first.kind).toBe("claimed");
    expect(await claimInvitation(d1, "iinv_send_11")).toEqual({
      kind: "refused", code: "send_in_progress", gateReason: null,
    });
  });

  it("12: A2's null-email claim is refused and released, never sent (A2)", async () => {
    seedCohort("icoh_send_12");
    seedInvitation("iinv_send_12", "icoh_send_12", null, "sending", 1);
    harness.overrideFirst("RETURNING id, email, person_name, send_attempts, gate_confirmation_id", {
      id: "iinv_send_12", email: null, person_name: null, send_attempts: 1,
      gate_confirmation_id: "igc_x",
    });
    const outcome = await sendInvitation(d1, "iinv_send_12", ctx);
    expect(outcome).toEqual({ kind: "refused", code: "invitation_not_sendable", gateReason: null });
    const row = await invitationRow("iinv_send_12");
    expect(row?.status).toBe("send_failed");
    expect(row?.email).toBeNull();
    expect(resend.sendResendEmail).not.toHaveBeenCalled();
  });

  it("13: a finalise that throws still reports the send and logs finaliseFailed (A3(ii))", async () => {
    seedCohort("icoh_send_13");
    seedInvitation("iinv_send_13", "icoh_send_13", "finalise@example.com");
    await confirmCurrent("icoh_send_13");
    harness.setBeforeRun((sql) => {
      if (sql.includes("SET status = ?3")) throw new Error("finalise failed");
    });
    const outcome = await sendInvitation(d1, "iinv_send_13", ctx);
    if (outcome.kind !== "attempted") throw new Error(`expected attempted, got ${outcome.kind}`);
    expect(outcome.emailSent).toBe(true);
    expect((await invitationRow("iinv_send_13"))?.status).toBe("sending");
    const info = vi.mocked(console.info);
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(info.mock.calls[0][0] as string)).toMatchObject({ finaliseFailed: true });
  });

  it("14: one PII-free structured line per attempt and none for a refusal (case 16)", async () => {
    seedCohort("icoh_send_14");
    seedInvitation("iinv_send_14", "icoh_send_14", "pii@example.com");
    await confirmCurrent("icoh_send_14");
    const attempted = await sendInvitation(d1, "iinv_send_14", ctx);
    expect(attempted.kind).toBe("attempted");

    const info = vi.mocked(console.info);
    expect(info).toHaveBeenCalledTimes(1);
    const raw = info.mock.calls[0][0] as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["emailSent", "event", "invitationId", "sendAttempt"]);
    expect(parsed.event).toBe("interview_invitation_send");
    expect(raw).not.toContain("@");
    for (const forbiddenKey of ["email", "personName", "organisationName"]) {
      expect(parsed).not.toHaveProperty(forbiddenKey);
    }

    info.mockClear();
    const refused = await sendInvitation(d1, "iinv_absent_14", ctx);
    expect(refused).toEqual({ kind: "refused", code: "invitation_not_found", gateReason: null });
    expect(info).not.toHaveBeenCalled();
  });

  it("15: the claim is one UPDATE … RETURNING with five binds in order (A2)", async () => {
    seedCohort("icoh_send_15");
    seedInvitation("iinv_send_15", "icoh_send_15", "shape@example.com");
    await confirmCurrent("icoh_send_15");
    const versions = currentGateVersions("A4");
    await sendInvitation(d1, "iinv_send_15", ctx);
    const returning = harness.runs.filter((run) => run.sql.includes("RETURNING"));
    expect(returning).toHaveLength(1);
    expect(returning[0].sql).toContain("UPDATE interview_invitations");
    expect(returning[0].args).toEqual([
      "iinv_send_15", "icoh_send_15", versions.checklistVersion, versions.consentTextVersion,
      `-${SEND_CLAIM_STALE_MINUTES} minutes`,
    ]);
  });
});
