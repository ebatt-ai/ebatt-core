/**
 * EBATT-904 Sprint 2 — the vendor execute batch on the migrations-built schema with
 * foreign keys ON. Every case starts from a real `createPreview` (subjectKind
 * `manufacturer_user`) so the token and digest are the shipped ones. Case 7 plants a
 * guard table that references the response the batch deletes, so the batch must roll back.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { executeDeletion, type ExecuteOutcome } from "../execute";
import { getDeletion } from "../log-queries";
import { createPreview, type PreviewOutcome } from "../preview";
import type { DeletionBuckets } from "../types";
import { createFakeBucket } from "./fake-bucket";
import { dumpTables } from "./fixture";
import {
  openVendorFixture,
  VENDOR_OTHER,
  VENDOR_PEER,
  VENDOR_SEEDED_TABLES,
  VENDOR_TARGET,
  VENDOR_TARGET_EMAIL,
} from "./vendor-fixture";

const OP = "op_ad_vendor_execute";
const ARTEFACT_KEY = "interview-artefacts/resp_ad_vendor/iart_ad_vendor";

let sqlite: SqliteDb;
let db: D1Database;
let manufacturer1: number;

beforeEach(() => {
  const fixture = openVendorFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
  manufacturer1 = fixture.ids.manufacturer1;
}, 60000);

afterEach(() => {
  sqlite?.exec("DROP TABLE IF EXISTS vendor_rollback_guard");
  sqlite?.close();
});

const row = (table: string, where: string): Record<string, unknown> | undefined =>
  sqlite.prepare(`SELECT * FROM ${table} WHERE ${where}`).all().map((r) => ({ ...r }))[0];

const count = (table: string, where = "1 = 1"): number =>
  Number(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).all()[0]?.n ?? 0);

const previewVendor = async (
  email: string,
): Promise<{ deletionId: string; token: string; counts: { delete: number; scrub: number; keep: number } }> => {
  const outcome: PreviewOutcome = await createPreview(db, {
    email, operatorUserId: OP, subjectKind: "manufacturer_user",
  });
  if (outcome.kind !== "ok") throw new Error(`expected ok preview, got ${outcome.kind}`);
  if (outcome.preview.token === null) throw new Error("expected a preview token");
  return {
    deletionId: outcome.preview.deletionId,
    token: outcome.preview.token,
    counts: outcome.preview.counts,
  };
};

const exec = (
  deletionId: string, token: string, emailTyped = VENDOR_TARGET_EMAIL,
  buckets?: DeletionBuckets,
): Promise<ExecuteOutcome> =>
  executeDeletion(db, {
    deletionId, token, emailTyped, override: { openOrder: false, unspentCredits: false },
  }, buckets);

const expectDone = (outcome: ExecuteOutcome): Extract<ExecuteOutcome, { kind: "done" }> => {
  if (outcome.kind !== "done") throw new Error(`expected done, got ${outcome.kind}`);
  return outcome;
};

const withArtefactBucket = (): DeletionBuckets => ({
  PROJECT_DOCS: createFakeBucket([ARTEFACT_KEY]),
});

describe("EBATT-904 Sprint 2 — vendor execute success", () => {
  it("tombstones the vendor, deletes its sessions and completes the row (case 1)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    const outcome = expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));

    expect(outcome.result.status).toBe("complete");
    expect(outcome.result.alreadyExecuted).toBe(false);
    expect(outcome.result.r2Pending).toBe(0);
    expect(outcome.result.counts).toEqual(preview.counts);

    const user = row("manufacturer_users", `id = '${VENDOR_TARGET}'`);
    expect(user?.email).toBe(`deleted-${preview.deletionId}@deleted.invalid`);
    expect(user?.first_name).toBeNull();
    expect(user?.last_name).toBeNull();
    expect(user?.verification_token).toBeNull();
    expect(user?.verification_expires).toBeNull();
    expect(user?.account_status).toBe("deleted");

    expect(count("manufacturer_sessions", `manufacturer_user_id = '${VENDOR_TARGET}'`)).toBe(0);
    expect(count("manufacturer_sessions", `manufacturer_user_id = '${VENDOR_OTHER}'`)).toBe(1);

    const deletion = await getDeletion(db, preview.deletionId);
    expect(deletion?.status).toBe("complete");
    expect(deletion?.executed_at).not.toBeNull();
    expect(deletion?.completed_at).not.toBeNull();
  }, 60000);

  it("withdraws the respondent, erases its children and the invitation contact (case 2)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));

    const respondent = row("interview_respondents", "id = 'resp_ad_vendor'");
    expect(respondent?.status).toBe("withdrawn");
    expect(respondent?.email).toBeNull();
    expect(respondent?.person_name).toBeNull();
    expect(respondent?.organisation_name).toBeNull();
    expect(respondent?.manufacturer_user_id).toBe(VENDOR_TARGET);

    for (const table of [
      "interview_answers", "interview_messages", "interview_reviews", "interview_verdicts",
    ]) {
      expect(count(table, "response_id = 'iresp_ad_vendor'"), table).toBe(0);
    }
    expect(count("interview_responses", "id = 'iresp_ad_vendor'")).toBe(0);
    expect(count("interview_consents", "respondent_id = 'resp_ad_vendor'")).toBe(0);
    expect(count("interview_artefacts", "respondent_id = 'resp_ad_vendor'")).toBe(0);

    const invitation = row("interview_invitations", "id = 'inv_ad_vendor'");
    expect(invitation?.status).toBe("withdrawn");
    expect(invitation?.email).toBeNull();
    expect(invitation?.person_name).toBeNull();
    expect(invitation?.organisation_name).toBeNull();
  }, 60000);

  it("keeps every commercial row and the profile unchanged (case 3)", async () => {
    const before = {
      quote: row("quote_responses", "id = 'qres_ad_target_open'"),
      credit: row("credits", `user_id = '${manufacturer1}'`),
      profile: row("manufacturer_profiles", `manufacturer_id = ${manufacturer1}`),
    };
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));

    expect(row("quote_responses", "id = 'qres_ad_target_open'")).toEqual(before.quote);
    expect(row("quote_responses", "id = 'qres_ad_target_open'")?.manufacturer_user_id)
      .toBe(VENDOR_TARGET);
    expect(row("credits", `user_id = '${manufacturer1}'`)).toEqual(before.credit);
    expect(row("manufacturer_profiles", `manufacturer_id = ${manufacturer1}`)).toEqual(before.profile);
  }, 60000);

  it("leaves the second vendor user's row, session and respondent untouched (case 4)", async () => {
    const before = {
      user: row("manufacturer_users", `id = '${VENDOR_OTHER}'`),
      session: row("manufacturer_sessions", `manufacturer_user_id = '${VENDOR_OTHER}'`),
      respondent: row("interview_respondents", "id = 'resp_ad_other'"),
    };
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));

    expect(row("manufacturer_users", `id = '${VENDOR_OTHER}'`)).toEqual(before.user);
    expect(row("manufacturer_sessions", `manufacturer_user_id = '${VENDOR_OTHER}'`)).toEqual(before.session);
    expect(row("interview_respondents", "id = 'resp_ad_other'")).toEqual(before.respondent);
  }, 60000);

  it("returns the stored counts on a second execute and writes nothing (case 5)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));
    const afterFirst = dumpTables(sqlite, VENDOR_SEEDED_TABLES);

    const again = expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));
    expect(again.result.status).toBe("complete");
    expect(again.result.alreadyExecuted).toBe(true);
    expect(again.result.r2Pending).toBe(0);
    expect(again.result.counts).toEqual(preview.counts);
    expect(dumpTables(sqlite, VENDOR_SEEDED_TABLES)).toEqual(afterFirst);
  }, 60000);
});

describe("EBATT-904 Sprint 2 — vendor refusals leave the row and the deletion unchanged", () => {
  const stillPreviewed = async (deletionId: string): Promise<void> => {
    expect(row("manufacturer_users", `id = '${VENDOR_TARGET}'`)?.account_status).toBe("active");
    expect((await getDeletion(db, deletionId))?.status).toBe("previewed");
  };

  it("answers email_mismatch for a wrong typed email (case 6)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    const outcome = await exec(preview.deletionId, preview.token, "wrong.vendor@example.test");
    expect(outcome).toEqual({ kind: "email_mismatch" });
    expect(JSON.stringify(outcome)).not.toContain(VENDOR_TARGET_EMAIL);
    await stillPreviewed(preview.deletionId);
  }, 60000);

  it("answers expired for an old token (case 6)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    sqlite.exec(`UPDATE account_deletions SET token_expires_at = '2020-01-01T00:00:00Z'
      WHERE id = '${preview.deletionId}'`);
    expect(await exec(preview.deletionId, preview.token)).toEqual({ kind: "expired" });
    await stillPreviewed(preview.deletionId);
  }, 60000);

  it("refuses when the target became the last admin (case 6)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    sqlite.exec(`UPDATE manufacturer_users SET account_status = 'suspended' WHERE id = '${VENDOR_PEER}'`);
    const outcome = await exec(preview.deletionId, preview.token);
    expect(outcome).toMatchObject({ kind: "refused" });
    if (outcome.kind === "refused") expect(outcome.codes).toContain("last_vendor_admin");
    await stillPreviewed(preview.deletionId);
  }, 60000);

  it("answers stale when a counted row appears after the preview (case 6)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    sqlite.exec(`INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at)
      VALUES ('ms_ad_stale', '${VENDOR_TARGET}', 1893456000)`);
    expect(await exec(preview.deletionId, preview.token)).toEqual({ kind: "stale" });
    await stillPreviewed(preview.deletionId);
  }, 60000);
});

describe("EBATT-904 Sprint 2 — rollback and the artefact storage step", () => {
  it("reports a forced batch failure as rolled_back and leaves every row unchanged (case 7)", async () => {
    sqlite.exec(`CREATE TABLE vendor_rollback_guard (
      id TEXT PRIMARY KEY, response_id TEXT REFERENCES interview_responses(id))`);
    sqlite.exec("INSERT INTO vendor_rollback_guard (id, response_id) VALUES ('guard', 'iresp_ad_vendor')");
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    const seeded = dumpTables(sqlite, VENDOR_SEEDED_TABLES);
    const rolled = await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket());
    expect(rolled).toMatchObject({ kind: "rolled_back", foreignKey: true });
    expect(count("vendor_rollback_guard", "id = 'guard'")).toBe(1);
    expect(dumpTables(sqlite, VENDOR_SEEDED_TABLES)).toEqual(seeded);
    expect(count("manufacturer_sessions", `manufacturer_user_id = '${VENDOR_TARGET}'`)).toBe(1);

    sqlite.exec("DELETE FROM vendor_rollback_guard WHERE id = 'guard'");
    const done = expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, withArtefactBucket()));
    expect(done.result.alreadyExecuted).toBe(false);
  }, 60000);

  it("deletes the artefact object and row when PROJECT_DOCS is bound (case 8)", async () => {
    const bucket = createFakeBucket([ARTEFACT_KEY]);
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, { PROJECT_DOCS: bucket }));

    expect(bucket.keys).toEqual([]);
    expect(count("interview_artefacts", "id = 'iart_ad_vendor'")).toBe(0);
  }, 60000);

  it("leaves the artefact delete_pending and still completes with no bucket (case 8)", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    const outcome = expectDone(await exec(preview.deletionId, preview.token, VENDOR_TARGET_EMAIL, {}));
    expect(outcome.result.status).toBe("complete");

    const artefact = row("interview_artefacts", "id = 'iart_ad_vendor'");
    expect(artefact?.status).toBe("delete_pending");
    expect(artefact?.response_id).toBeNull();
  }, 60000);
});
