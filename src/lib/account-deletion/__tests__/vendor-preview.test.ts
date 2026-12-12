/**
 * EBATT-904 Sprint 1 — the vendor preview on the migrations-built schema.
 * Proves the lower(email) lookup and ambiguity rule, both non-overridable vendor
 * refusals, the 14-table `VENDOR_COUNTS` registry (A1), the digest and the exactly
 * one log row. The service is real; nothing is mocked.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { getDeletion } from "../log-queries";
import { canonicalPreviewPayload, createPreview, sha256Hex } from "../preview";
import type { DeletionPreview } from "../types";
import { findVendorAccountByEmail, VENDOR_COUNTS } from "../vendor-user";
import { createFakeBucket } from "./fake-bucket";
import { dumpTables } from "./fixture";
import {
  openVendorFixture,
  run,
  VENDOR_SEEDED_TABLES,
  VENDOR_SOLE_EMAIL,
  VENDOR_TARGET,
  VENDOR_TARGET_EMAIL,
} from "./vendor-fixture";

const OP = "op_ad_vendor";
const CHECKLIST_KEYS = 10;

let sqlite: SqliteDb;
let db: D1Database;

beforeEach(() => {
  const fixture = openVendorFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
}, 60000);

afterEach(() => {
  sqlite?.close();
});

const rowCount = (table: string): number =>
  Number(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0]?.n ?? 0);

const previewVendor = async (email: string): Promise<DeletionPreview> => {
  const outcome = await createPreview(db, {
    email, operatorUserId: OP, subjectKind: "manufacturer_user",
  });
  if (outcome.kind !== "ok") throw new Error(`expected ok preview, got ${outcome.kind}`);
  return outcome.preview;
};

const codesOf = (preview: DeletionPreview): string[] =>
  preview.refusals.map((refusal) => refusal.code);

describe("EBATT-904 Sprint 1 — vendor lookup", () => {
  it("finds the single row for a case-variant email, and two case-variant rows are ambiguous", async () => {
    const found = await findVendorAccountByEmail(db, "VENDOR.TARGET@EXAMPLE.TEST");
    expect(found.kind).toBe("found");
    if (found.kind === "found") {
      expect(found.account.id).toBe(VENDOR_TARGET);
      expect(found.account.email).toBe(VENDOR_TARGET_EMAIL);
      expect(found.account.role).toBe("admin");
      expect(found.account.createdAt).toBe(1767225600);
    }

    run(
      sqlite,
      `INSERT INTO manufacturer_users (id, manufacturer_id, email, role, account_status)
       VALUES ('mu_ad_dup', (SELECT manufacturer_id FROM manufacturer_users WHERE id = ?1),
               'Vendor.Target@Example.Test', 'sales_rep', 'active')`,
      VENDOR_TARGET,
    );
    expect(await findVendorAccountByEmail(db, VENDOR_TARGET_EMAIL)).toEqual({ kind: "ambiguous" });
  });

  it("returns not_found for an unknown vendor email and writes no log row", async () => {
    const before = rowCount("account_deletions");
    expect(await createPreview(db, {
      email: "nobody.vendor@example.test", operatorUserId: OP, subjectKind: "manufacturer_user",
    })).toEqual({ kind: "not_found" });
    expect(rowCount("account_deletions")).toBe(before);
  });
});

describe("EBATT-904 Sprint 1 — clean vendor preview", () => {
  it("writes exactly one previewed row with a token, expiry and recomputable digest", async () => {
    const started = Date.now();
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);

    expect(preview.deletionId).toMatch(/^ad_/);
    expect(preview.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const expires = new Date(preview.expiresAt as string).getTime();
    expect(expires - started).toBeGreaterThanOrEqual(25 * 60 * 1000);
    expect(expires - started).toBeLessThanOrEqual(35 * 60 * 1000);

    const row = await getDeletion(db, preview.deletionId);
    expect(row?.subject_kind).toBe("manufacturer_user");
    expect(row?.subject_id).toBe(VENDOR_TARGET);
    expect(row?.status).toBe("previewed");
    expect(row?.token_hash).toBe(await sha256Hex(preview.token as string));
    expect(row?.token_hash).not.toBe(preview.token);
    expect(row?.preview_digest).toBe(
      await sha256Hex(canonicalPreviewPayload([], preview.tables)),
    );
  });

  it("case 6: measures the seeded artefact key against an injected empty bucket", async () => {
    const outcome = await createPreview(
      db,
      { email: VENDOR_TARGET_EMAIL, operatorUserId: OP, subjectKind: "manufacturer_user" },
      { PROJECT_DOCS: createFakeBucket() },
    );
    if (outcome.kind !== "ok") throw new Error(`expected ok preview, got ${outcome.kind}`);
    expect(outcome.preview.r2).toEqual({
      files: 0, bytes: 0, sharedKept: 0, refused: 0, complete: true,
      buckets: [{ bucket: "PROJECT_DOCS", files: 0, bytes: 0, complete: true }],
    });
  });

  it("returns a ten-item checklist with no stripe key and exposes no email or name", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    expect(preview.checklist).toHaveLength(CHECKLIST_KEYS);
    expect(preview.checklist.map((item) => item.key)).not.toContain("stripe");

    const row = await getDeletion(db, preview.deletionId);
    for (const personal of [VENDOR_TARGET_EMAIL, "Zelda", "Quixote"]) {
      expect(JSON.stringify(preview)).not.toContain(personal);
      expect(JSON.stringify(row)).not.toContain(personal);
    }
  });
});

describe("EBATT-904 Sprint 1 — vendor refusals", () => {
  it("refuses an already-deleted vendor row with no token and stores a refused row", async () => {
    run(sqlite, "UPDATE manufacturer_users SET account_status = 'deleted' WHERE id = ?1", VENDOR_TARGET);
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);

    expect(codesOf(preview)).toContain("already_deleted");
    expect(preview.token).toBeNull();
    expect(preview.expiresAt).toBeNull();

    const row = await getDeletion(db, preview.deletionId);
    expect(row?.status).toBe("refused");
    expect(JSON.parse(row?.refusal_codes as string)).toEqual(["already_deleted"]);
  });

  it("refuses the sole active admin while a submitted or under_review response is open", async () => {
    for (const status of ["submitted", "under_review"]) {
      run(sqlite, "UPDATE quote_responses SET status = ?1 WHERE id = 'qres_ad_sole_open'", status);
      const preview = await previewVendor(VENDOR_SOLE_EMAIL);
      expect(codesOf(preview), status).toContain("last_vendor_admin");
      expect(preview.token).toBeNull();
      const row = await getDeletion(db, preview.deletionId);
      expect(row?.status).toBe("refused");
    }
  });

  it("clears last_vendor_admin for a peer admin or only closed responses", async () => {
    const withPeer = await previewVendor(VENDOR_TARGET_EMAIL);
    expect(codesOf(withPeer)).not.toContain("last_vendor_admin");
    expect(withPeer.token).not.toBeNull();

    for (const status of ["accepted", "rejected"]) {
      run(sqlite, "UPDATE quote_responses SET status = ?1 WHERE id = 'qres_ad_sole_open'", status);
      const sole = await previewVendor(VENDOR_SOLE_EMAIL);
      expect(codesOf(sole), status).not.toContain("last_vendor_admin");
      expect(sole.token, status).not.toBeNull();
    }
  });
});

describe("EBATT-904 Sprint 1 — VENDOR_COUNTS registry (A1)", () => {
  it("returns exactly the 14 vendor tables in registry order with their row counts", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);

    const expected: Record<string, { outcome: string; rows: number }> = {
      manufacturer_sessions: { outcome: "delete", rows: 1 },
      interview_answers: { outcome: "delete", rows: 1 },
      interview_messages: { outcome: "delete", rows: 1 },
      interview_reviews: { outcome: "delete", rows: 1 },
      interview_verdicts: { outcome: "delete", rows: 1 },
      interview_artefacts: { outcome: "delete", rows: 1 },
      interview_responses: { outcome: "delete", rows: 1 },
      interview_consents: { outcome: "delete", rows: 1 },
      manufacturer_profiles: { outcome: "scrub", rows: 1 },
      manufacturer_users: { outcome: "scrub", rows: 1 },
      interview_respondents: { outcome: "scrub", rows: 1 },
      interview_invitations: { outcome: "scrub", rows: 1 },
      quote_responses: { outcome: "keep", rows: 2 },
      credits: { outcome: "keep", rows: 1 },
    };

    expect(preview.tables.map((row) => row.table))
      .toEqual(VENDOR_COUNTS.map((spec) => spec.table));
    expect(preview.tables).toEqual(
      VENDOR_COUNTS.map((spec) => ({
        table: spec.table,
        outcome: expected[spec.table].outcome,
        rows: expected[spec.table].rows,
      })),
    );
    const tableNames = preview.tables.map((row) => row.table);
    for (const userOnly of ["users", "user_sessions", "api_keys"]) {
      expect(tableNames).not.toContain(userOnly);
    }

    expect(preview.counts).toEqual({ delete: 8, scrub: 4, keep: 3 });
    for (const outcome of ["delete", "scrub", "keep"] as const) {
      const sum = preview.tables
        .filter((row) => row.outcome === outcome)
        .reduce((total, row) => total + row.rows, 0);
      expect(sum).toBe(preview.counts[outcome]);
    }
  });

  it("does not count the second vendor user's session or respondent", async () => {
    const preview = await previewVendor(VENDOR_TARGET_EMAIL);
    const byTable = new Map(preview.tables.map((row) => [row.table, row.rows]));
    expect(byTable.get("manufacturer_sessions")).toBe(1);
    expect(byTable.get("interview_respondents")).toBe(1);
    // The control vendor has its own session + respondent in the same manufacturer.
    expect(rowCount("manufacturer_sessions")).toBe(2);
    expect(rowCount("interview_respondents")).toBe(2);
  });
});

describe("EBATT-904 Sprint 1 — one write", () => {
  it("changes only account_deletions, by exactly one row", async () => {
    const before = dumpTables(sqlite, VENDOR_SEEDED_TABLES);
    await previewVendor(VENDOR_TARGET_EMAIL);
    const after = dumpTables(sqlite, VENDOR_SEEDED_TABLES);

    for (const table of VENDOR_SEEDED_TABLES) {
      if (table === "account_deletions") continue;
      expect(after[table], table).toEqual(before[table]);
    }
    expect(after.account_deletions).toHaveLength(before.account_deletions.length + 1);
  });
});
