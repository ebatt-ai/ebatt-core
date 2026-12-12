/**
 * EBATT-889 Sprint 4 — the preview service on real SQLite.
 * Proves: a clean target gets a token/digest and a `previewed` row, a staff
 * target is refused with no token, overridable refusals still preview, unknown
 * and ambiguous emails write nothing, the per-table totals agree with the
 * counts, and `r2`/checklist follow the fixed contract.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { EXTERNAL_SYSTEMS_CHECKLIST } from "../checklist";
import { getDeletion } from "../log-queries";
import { canonicalPreviewPayload, createPreview } from "../preview";
import { computeScope } from "../scope";
import type { DeletionPreview } from "../types";
import { createFakeBucket } from "./fake-bucket";
import {
  dumpTables, openDeletionFixture, OTHER, SEEDED_TABLES, TARGET,
} from "./fixture";
import { insertUser, openTestDb, run, seedAccounts, type TestAccounts } from "./schema";

let sqlite: SqliteDb;
let db: D1Database;
let accounts: TestAccounts;

beforeEach(() => {
  const opened = openTestDb();
  sqlite = opened.sqlite;
  db = opened.db;
  accounts = seedAccounts(sqlite);
});

afterEach(() => {
  sqlite.close();
});

const rowCount = (table: string): number =>
  Number(sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0]?.n ?? 0);

const previewFor = async (email: string): Promise<DeletionPreview> => {
  const outcome = await createPreview(db, { email, operatorUserId: "op_1" });
  if (outcome.kind !== "ok") throw new Error(`expected ok preview, got ${outcome.kind}`);
  return outcome.preview;
};

const sha256Hex = async (value: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
};

describe("EBATT-889 Sprint 4 — clean target", () => {
  it("returns a token and a 30-minute expiry and stores a previewed row", async () => {
    const started = Date.now();
    const preview = await previewFor("target@example.test");

    expect(preview.deletionId).toMatch(/^ad_/);
    expect(preview.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(preview.expiresAt).not.toBeNull();
    const expires = new Date(preview.expiresAt as string).getTime();
    expect(expires - started).toBeGreaterThanOrEqual(25 * 60 * 1000);
    expect(expires - started).toBeLessThanOrEqual(35 * 60 * 1000);

    const row = await getDeletion(db, preview.deletionId);
    expect(row?.status).toBe("previewed");
    expect(row?.subject_id).toBe(accounts.user);
    expect(row?.operator_user_id).toBe("op_1");
    expect(row?.token_hash).not.toBeNull();
    expect(row?.token_hash).not.toBe(preview.token);
    expect(row?.token_hash).toBe(await sha256Hex(preview.token as string));
    expect(row?.token_expires_at).toBe(preview.expiresAt);
  });

  it("stores the canonical digest AD_S2 can recompute", async () => {
    const preview = await previewFor("target@example.test");
    const scope = await computeScope(db, accounts.user);
    const expected = await sha256Hex(canonicalPreviewPayload(scope.sealedProjectIds, preview.tables));
    const row = await getDeletion(db, preview.deletionId);
    expect(row?.preview_digest).toBe(expected);
  });
});

describe("EBATT-889 Sprint 4 — refusals", () => {
  it("refuses a staff target with no token and stores a refused row", async () => {
    insertUser(sqlite, "u_staff", "staff@example.test", "admin");
    const preview = await previewFor("staff@example.test");

    expect(preview.refusals.map((refusal) => refusal.code)).toContain("staff");
    expect(preview.token).toBeNull();
    expect(preview.expiresAt).toBeNull();

    const row = await getDeletion(db, preview.deletionId);
    expect(row?.status).toBe("refused");
    expect(Array.isArray(JSON.parse(row?.refusal_codes as string))).toBe(true);
  });

  it("still previews an overridable open paid order", async () => {
    run(
      sqlite,
      "INSERT INTO design_review_orders (id, project_context_id, user_id, status) VALUES ('dro1', NULL, ?1, 'requested')",
      accounts.user,
    );
    const preview = await previewFor("target@example.test");

    expect(preview.refusals).toContainEqual({
      code: "open_paid_order",
      overridable: true,
      detail: "account has an open paid design-review order",
    });
    expect(preview.token).not.toBeNull();
    const row = await getDeletion(db, preview.deletionId);
    expect(row?.status).toBe("previewed");
  });
});

describe("EBATT-889 Sprint 4 — lookup failures write nothing", () => {
  it("returns not_found for an unknown email", async () => {
    const before = rowCount("account_deletions");
    expect(await createPreview(db, { email: "nobody@example.test", operatorUserId: "op_1" }))
      .toEqual({ kind: "not_found" });
    expect(rowCount("account_deletions")).toBe(before);
  });

  it("returns ambiguous for case-variant duplicates and writes nothing", async () => {
    insertUser(sqlite, "u_dup_lower", "dup@example.test");
    insertUser(sqlite, "u_dup_upper", "DUP@example.test");
    const before = rowCount("account_deletions");
    expect(await createPreview(db, { email: "dup@example.test", operatorUserId: "op_1" }))
      .toEqual({ kind: "ambiguous" });
    expect(rowCount("account_deletions")).toBe(before);
  });
});

describe("EBATT-889 Sprint 4 — counts and fixed contract", () => {
  it("sums the table rows into the outcome totals", async () => {
    const preview = await previewFor("target@example.test");
    for (const outcome of ["delete", "scrub", "keep"] as const) {
      const sum = preview.tables
        .filter((row) => row.outcome === outcome)
        .reduce((total, row) => total + row.rows, 0);
      expect(sum).toBe(preview.counts[outcome]);
    }
  });

  it("returns an empty complete summary and a fresh 11-entry checklist", async () => {
    const preview = await previewFor("target@example.test");
    expect(preview.r2).toEqual({
      files: 0, bytes: 0, sharedKept: 0, refused: 0, complete: true, buckets: [],
    });
    expect(preview.checklist).toHaveLength(11);
    const originalLength = EXTERNAL_SYSTEMS_CHECKLIST.length;
    preview.checklist.pop();
    expect(EXTERNAL_SYSTEMS_CHECKLIST).toHaveLength(originalLength);
  });
});

describe("EBATT-908 Sprint 3 — measured summary (migrations fixture)", () => {
  let fixtureSqlite: SqliteDb;
  let fixtureDb: D1Database;

  beforeEach(async () => {
    const fixture = await openDeletionFixture();
    fixtureSqlite = fixture.sqlite;
    fixtureDb = fixture.db;
  }, 60000);

  afterEach(() => {
    fixtureSqlite.close();
  });

  const previewWith = async (
    buckets?: Parameters<typeof createPreview>[2],
  ): Promise<DeletionPreview> => {
    const outcome = await createPreview(
      fixtureDb, { email: "target@example.test", operatorUserId: "op_1" }, buckets,
    );
    if (outcome.kind !== "ok") throw new Error(`expected ok preview, got ${outcome.kind}`);
    return outcome.preview;
  };

  const outputKey = "workflow-outputs/pw_ad_target/out.json";
  const staged = [
    "staging/dr_ad_sealed/a.zip",
    "staging/dr_ad_sealed/b.zip",
  ];
  const docKeys = [
    "project-docs/u_ad_target/sealed.pdf",
    "interview-artefacts/resp_ad_operator/art_ad_operator",
    ...staged,
  ];

  it("case 1: measures both bound buckets and reports per-bucket counts", async () => {
    const docs = createFakeBucket(docKeys);
    const outputs = createFakeBucket([outputKey]);
    const preview = await previewWith({ PROJECT_DOCS: docs, WORKFLOW_OUTPUTS: outputs });

    const docBytes = docKeys.reduce((sum, key) => sum + key.length, 0);
    const outBytes = outputKey.length;
    expect(preview.r2).toEqual({
      files: docKeys.length + 1,
      bytes: docBytes + outBytes,
      sharedKept: 0,
      refused: 0,
      complete: true,
      buckets: [
        { bucket: "PROJECT_DOCS", files: docKeys.length, bytes: docBytes, complete: true },
        { bucket: "WORKFLOW_OUTPUTS", files: 1, bytes: outBytes, complete: true },
      ],
    });
  });

  it("case 2: reports a lower bound when the bindings are absent, not a false zero", async () => {
    const preview = await previewWith();
    expect(preview.r2.complete).toBe(false);
    expect(preview.r2.files).toBe(0);
    expect(preview.r2.buckets.every((bucket) => bucket.complete === false)).toBe(true);
  });

  it("case 4: keeps a content object another account references out of the count", async () => {
    const hash = "c".repeat(64);
    const key = `objects/${hash}`;
    run(
      fixtureSqlite,
      `INSERT INTO doc_versions
         (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
       VALUES ('dv_ad_shared', 'dr_ad_sealed', 2, ?1, ?2, 10, 'shared.pdf', 'pdf', ?3)`,
      hash, key, TARGET,
    );
    run(
      fixtureSqlite,
      `INSERT INTO doc_versions
         (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
       VALUES ('dv_ad_o_shared', 'dr_o_ad', 2, ?1, ?2, 10, 'shared.pdf', 'pdf', ?3)`,
      hash, key, OTHER,
    );
    const docs = createFakeBucket([key]);
    const preview = await previewWith({
      PROJECT_DOCS: docs, WORKFLOW_OUTPUTS: createFakeBucket(),
    });

    expect(preview.r2.sharedKept).toBe(1);
    expect(preview.r2.files).toBe(0);
    expect(preview.r2.complete).toBe(true);
    expect(docs.keys).toContain(key);
  });

  it("case 5: writes one log row, no pending row and no business table", async () => {
    const fixtureCount = (table: string): number =>
      Number(fixtureSqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0]?.n ?? 0);
    const before = dumpTables(fixtureSqlite, SEEDED_TABLES);
    const deletionsBefore = fixtureCount("account_deletions");
    const preview = await previewWith({
      PROJECT_DOCS: createFakeBucket(docKeys),
      WORKFLOW_OUTPUTS: createFakeBucket([outputKey]),
    });

    expect(preview.deletionId).toMatch(/^ad_/);
    expect(fixtureCount("account_deletions")).toBe(deletionsBefore + 1);
    expect(fixtureCount("account_deletion_r2_pending")).toBe(0);
    expect(dumpTables(fixtureSqlite, SEEDED_TABLES)).toEqual(before);
  });
});
