/**
 * EBATT-967 Sprint 1 — the operator gate, the feature parser and the list query (SPEC §8.1 cases 1–11).
 *
 * The tenant resolver is mocked (the `switch.test.ts` pattern) so the gate's contract is the
 * switch order, the Host it hands the resolver and the comparison to DEFAULT_TENANT_ID. The list
 * runs on real SQLite through 0131 + a minimal `users` table, so the IN list, the ORDER BY CASE,
 * the LEFT JOIN and rowid tie-break are exercised by the engine, not a mock.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";

const { resolveTenantFromHost } = vi.hoisted(() => ({
  resolveTenantFromHost: vi.fn(),
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenantFromHost,
}));

import {
  decideTestimonial,
  featureTally,
  isTestimonialsAdminEnabled,
  listTestimonials,
  parseFeatureIds,
  testimonialAdminGate,
} from "../operator";
import { TESTIMONIAL_FEATURES } from "../features";
import { TESTIMONIAL_CONSENT_VERSION, canonicalContent } from "../types";
import { sha256Hex } from "@/lib/catalogue-review/attested";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const USERS_TABLE = `CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL)`;
const ORIGINAL_SWITCH = process.env.TESTIMONIALS_ENABLED;

let sqlite: SqliteDb;
let db: D1Database;

const quote = (value: string | null): string =>
  value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

interface SeedTestimonial {
  id: string;
  userId?: string;
  tenantId?: string;
  status?: string;
  submittedAt?: string;
  decidedAt?: string | null;
  body?: string | null;
  byline?: string | null;
  featuresTicked?: string | null;
  featuresProven?: string | null;
  contentSha256?: string | null;
}

const PINNED_HASH = "c20465d715e7452e272a9ab12878e477fd8fcb40c92d1da5abfcfd8ce0968f77";

/** The stored hash for the default fixture content, so approve matches it. */
function hashOf(body: string, byline: string, features: readonly "ieee485"[]): string {
  return createHash("sha256").update(canonicalContent(body, byline, features)).digest("hex");
}

function decisionColumns(id: string): Row {
  return rows(
    `SELECT status, decided_at, decided_by FROM testimonials WHERE id = '${id}'`,
  )[0];
}

function seedTestimonial(row: SeedTestimonial): void {
  const values = [
    quote(row.id),
    quote(row.tenantId ?? "ebatt"),
    quote(row.userId ?? "u-author"),
    quote(row.body === undefined ? "A clean testimonial body long enough." : row.body),
    quote(row.byline === undefined ? "Sarah K." : row.byline),
    quote("initial"),
    "0",
    quote(row.featuresTicked === undefined ? JSON.stringify(["ieee485"]) : row.featuresTicked),
    quote(row.featuresProven === undefined ? JSON.stringify(["ieee485"]) : row.featuresProven),
    quote(row.contentSha256 === undefined ? "a".repeat(64) : row.contentSha256),
    quote(TESTIMONIAL_CONSENT_VERSION),
    quote(row.status ?? "submitted"),
    quote(row.submittedAt ?? "2026-12-01 09:00:00"),
    quote(row.decidedAt ?? null),
    "NULL",
    "NULL",
    "NULL",
  ];
  sqlite.exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at, decided_at,
        decided_by, withdrawn_at, github_issue_number)
     VALUES (${values.join(", ")})`,
  );
}

function setupCfContext(env: Record<string, unknown>): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const request = (host = "ebatt.ai"): Request =>
  new Request("https://ebatt.ai/api/v1/admin/testimonials", { headers: { Host: host } });

beforeEach(() => {
  resolveTenantFromHost.mockReset();
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("testimonials"));
  sqlite.exec(USERS_TABLE);
  sqlite.exec(`INSERT INTO users (id, email) VALUES ('u-author', 'author@example.com')`);
  db = createSqliteD1(sqlite).db;
  clearCfContext();
});

afterEach(() => {
  sqlite.close();
  clearCfContext();
  if (ORIGINAL_SWITCH === undefined) delete process.env.TESTIMONIALS_ENABLED;
  else process.env.TESTIMONIALS_ENABLED = ORIGINAL_SWITCH;
});

describe("isTestimonialsAdminEnabled", () => {
  it("is true only for the exact string \"true\"", () => {
    for (const value of [undefined, "TRUE", "1", ""]) {
      if (value === undefined) delete process.env.TESTIMONIALS_ENABLED;
      else process.env.TESTIMONIALS_ENABLED = value;
      expect(isTestimonialsAdminEnabled(), `value ${JSON.stringify(value)}`).toBe(false);
    }

    process.env.TESTIMONIALS_ENABLED = "true";
    expect(isTestimonialsAdminEnabled()).toBe(true);
  });
});

describe("testimonialAdminGate", () => {
  it("checks the switch before the tenant resolver: off is 404 and no lookup", async () => {
    delete process.env.TESTIMONIALS_ENABLED;
    setupCfContext({ DB: db });

    const gate = await testimonialAdminGate(request());

    expect(gate).toEqual({ allowed: false, status: 404, message: "Not found" });
    expect(resolveTenantFromHost).not.toHaveBeenCalled();
  });

  it("returns 503 with no D1 binding and does not resolve a tenant", async () => {
    process.env.TESTIMONIALS_ENABLED = "true";

    const gate = await testimonialAdminGate(request());

    expect(gate).toEqual({
      allowed: false,
      status: 503,
      message: "Service temporarily unavailable",
    });
    expect(resolveTenantFromHost).not.toHaveBeenCalled();
  });

  it("allows the home tenant and refuses a branded tenant with 404", async () => {
    process.env.TESTIMONIALS_ENABLED = "true";
    setupCfContext({ DB: db });

    resolveTenantFromHost.mockResolvedValueOnce({ id: "ebatt" });
    await expect(testimonialAdminGate(request())).resolves.toEqual({ allowed: true, db });

    resolveTenantFromHost.mockResolvedValueOnce({ id: "branded" });
    await expect(testimonialAdminGate(request("branded.example"))).resolves.toEqual({
      allowed: false,
      status: 404,
      message: "Not found",
    });
    expect(resolveTenantFromHost).toHaveBeenLastCalledWith("branded.example", { DB: db });
  });
});

describe("parseFeatureIds", () => {
  it("keeps known ids in stored order and drops unknown ids and non-strings", () => {
    expect(parseFeatureIds(JSON.stringify(["ups", "bogus", 7, null, "ieee485"])))
      .toEqual(["ups", "ieee485"]);
  });

  it("returns [] for malformed JSON, null and a non-array", () => {
    expect(parseFeatureIds("{not json")).toEqual([]);
    expect(parseFeatureIds(null)).toEqual([]);
    expect(parseFeatureIds(JSON.stringify({ id: "ieee485" }))).toEqual([]);
  });
});

describe("listTestimonials", () => {
  it("returns submitted rows before approved rows", async () => {
    seedTestimonial({ id: "a-approved", status: "approved", submittedAt: "2026-11-01 09:00:00", decidedAt: "2026-12-09 09:00:00" });
    seedTestimonial({ id: "s-late", status: "submitted", submittedAt: "2026-12-08 09:00:00" });

    const list = await listTestimonials(db, "ebatt");

    expect(list.map((row) => row.id)).toEqual(["s-late", "a-approved"]);
  });

  it("orders submitted oldest first and approved newest decided_at first, with rowid tie-break", async () => {
    seedTestimonial({ id: "s-old", submittedAt: "2026-12-01 09:00:00" });
    seedTestimonial({ id: "s-new", submittedAt: "2026-12-02 09:00:00" });
    seedTestimonial({ id: "tie-first", submittedAt: "2026-12-04 09:00:00" });
    seedTestimonial({ id: "tie-second", submittedAt: "2026-12-04 09:00:00" });
    seedTestimonial({ id: "a-older", status: "approved", submittedAt: "2026-11-01 09:00:00", decidedAt: "2026-12-03 09:00:00" });
    seedTestimonial({ id: "a-newer", status: "approved", submittedAt: "2026-11-02 09:00:00", decidedAt: "2026-12-05 09:00:00" });

    const list = await listTestimonials(db, "ebatt");

    expect(list.map((row) => row.id)).toEqual([
      "s-old",
      "s-new",
      "tie-second",
      "tie-first",
      "a-newer",
      "a-older",
    ]);
  });

  it("defaults to submitted+approved and never returns a declined or withdrawn row", async () => {
    seedTestimonial({ id: "s1", status: "submitted" });
    seedTestimonial({ id: "a1", status: "approved", decidedAt: "2026-12-03 09:00:00" });
    seedTestimonial({ id: "d1", status: "declined", decidedAt: "2026-12-03 09:00:00" });
    seedTestimonial({ id: "w1", status: "withdrawn" });

    const all = await listTestimonials(db, "ebatt");
    expect(all.map((row) => row.id).sort()).toEqual(["a1", "s1"]);

    const submitted = await listTestimonials(db, "ebatt", "submitted");
    expect(submitted.map((row) => row.id)).toEqual(["s1"]);

    const approved = await listTestimonials(db, "ebatt", "approved");
    expect(approved.map((row) => row.id)).toEqual(["a1"]);
  });

  it("joins the author's email and yields null for a missing user", async () => {
    seedTestimonial({ id: "with-user", userId: "u-author" });
    seedTestimonial({ id: "no-user", userId: "u-missing" });

    const list = await listTestimonials(db, "ebatt");
    const byId = new Map(list.map((row) => [row.id, row]));

    expect(byId.get("with-user")?.email).toBe("author@example.com");
    expect(byId.get("no-user")?.email).toBeNull();
  });

  it("is tenant-scoped: another tenant's rows never appear", async () => {
    seedTestimonial({ id: "home", tenantId: "ebatt" });
    seedTestimonial({ id: "other", tenantId: "branded" });

    const list = await listTestimonials(db, "ebatt");

    expect(list.map((row) => row.id)).toEqual(["home"]);
  });

  it("maps both JSON columns and keeps submittedAt/decidedAt as stored", async () => {
    seedTestimonial({
      id: "mapped",
      featuresTicked: JSON.stringify(["ups", "bogus", "h2venting"]),
      featuresProven: JSON.stringify(["ups"]),
      submittedAt: "2026-12-01 09:00:00",
      decidedAt: null,
    });

    const [row] = await listTestimonials(db, "ebatt");

    expect(row.featuresTicked).toEqual(["ups", "h2venting"]);
    expect(row.featuresProven).toEqual(["ups"]);
    expect(row.submittedAt).toBe("2026-12-01 09:00:00");
    expect(row.decidedAt).toBeNull();
    expect(rows(`SELECT status FROM testimonials WHERE id = 'mapped'`)[0].status).toBe("submitted");
  });
});

const DEFAULT_BODY = "A clean testimonial body long enough.";
const DEFAULT_BYLINE = "Sarah K.";
const DEFAULT_FEATURES = ["ieee485"] as const;
const DEFAULT_HASH = hashOf(DEFAULT_BODY, DEFAULT_BYLINE, DEFAULT_FEATURES);

function seedApprovalRow(id: string, overrides: Omit<SeedTestimonial, "id"> = {}): void {
  seedTestimonial({ id, body: DEFAULT_BODY, byline: DEFAULT_BYLINE, contentSha256: DEFAULT_HASH, ...overrides });
}

describe("decideTestimonial", () => {
  it("approves a submitted row with a matching hash and sets the decision columns", async () => {
    seedApprovalRow("a");

    const outcome = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");

    expect(outcome).toEqual({ ok: true, status: "approved" });
    const row = decisionColumns("a");
    expect(row.status).toBe("approved");
    expect(row.decided_at).not.toBeNull();
    expect(row.decided_by).toBe("u-op");
  });

  it("refuses approve after the body changed in D1 and leaves the row untouched", async () => {
    seedApprovalRow("a");
    sqlite.exec(`UPDATE testimonials SET body = '${DEFAULT_BODY} Changed.' WHERE id = 'a'`);

    const outcome = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");

    expect(outcome).toEqual({ ok: false, reason: "hash_mismatch" });
    const row = decisionColumns("a");
    expect(row.status).toBe("submitted");
    expect(row.decided_at).toBeNull();
    expect(row.decided_by).toBeNull();
  });

  it("refuses approve after the byline changed", async () => {
    seedApprovalRow("a");
    sqlite.exec(`UPDATE testimonials SET byline = 'Sarah Khan' WHERE id = 'a'`);

    const outcome = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");

    expect(outcome).toEqual({ ok: false, reason: "hash_mismatch" });
    expect(decisionColumns("a").status).toBe("submitted");
  });

  it("refuses approve after features_proven changed", async () => {
    seedApprovalRow("a");
    sqlite.exec(`UPDATE testimonials SET features_proven = '["ieee485","h2venting"]' WHERE id = 'a'`);

    const outcome = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");

    expect(outcome).toEqual({ ok: false, reason: "hash_mismatch" });
    expect(decisionColumns("a").status).toBe("submitted");
  });

  it("refuses approve with a null content_sha256", async () => {
    seedApprovalRow("a", { contentSha256: null });

    const outcome = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");

    expect(outcome).toEqual({ ok: false, reason: "hash_mismatch" });
    expect(decisionColumns("a").status).toBe("submitted");
  });

  it("declines a submitted row", async () => {
    seedApprovalRow("a");

    const outcome = await decideTestimonial(db, "ebatt", "a", "decline", "u-op");

    expect(outcome).toEqual({ ok: true, status: "declined" });
    const row = decisionColumns("a");
    expect(row.status).toBe("declined");
    expect(row.decided_by).toBe("u-op");
  });

  it("takes down an approved row and updates the decision columns", async () => {
    seedApprovalRow("a", { status: "approved", decidedAt: "2026-12-03 09:00:00" });

    const outcome = await decideTestimonial(db, "ebatt", "a", "take_down", "u-op");

    expect(outcome).toEqual({ ok: true, status: "declined" });
    const row = decisionColumns("a");
    expect(row.status).toBe("declined");
    expect(row.decided_by).toBe("u-op");
  });

  it("returns invalid_transition and writes nothing for every disallowed from-status", async () => {
    seedApprovalRow("approved-row", { status: "approved", decidedAt: "2026-12-03 09:00:00" });
    seedApprovalRow("submitted-row");
    seedApprovalRow("declined-row", { status: "declined", decidedAt: "2026-12-03 09:00:00" });
    seedApprovalRow("withdrawn-row", { status: "withdrawn" });

    const attempts: Array<[string, "approve" | "decline" | "take_down"]> = [
      ["approved-row", "decline"],
      ["submitted-row", "take_down"],
      ["declined-row", "approve"],
      ["declined-row", "decline"],
      ["declined-row", "take_down"],
      ["withdrawn-row", "approve"],
      ["withdrawn-row", "decline"],
      ["withdrawn-row", "take_down"],
    ];
    for (const [id, action] of attempts) {
      const before = decisionColumns(id);
      const outcome = await decideTestimonial(db, "ebatt", id, action, "u-op");
      expect(outcome, `${action} on ${id}`).toEqual({ ok: false, reason: "invalid_transition" });
      expect(decisionColumns(id), `${action} on ${id}`).toEqual(before);
    }
  });

  it("returns not_found for an unknown id and another tenant's id", async () => {
    seedApprovalRow("other-tenant", { tenantId: "branded" });

    await expect(decideTestimonial(db, "ebatt", "missing", "approve", "u-op")).resolves.toEqual({
      ok: false,
      reason: "not_found",
    });
    await expect(
      decideTestimonial(db, "ebatt", "other-tenant", "approve", "u-op"),
    ).resolves.toEqual({ ok: false, reason: "not_found" });
    expect(decisionColumns("other-tenant").status).toBe("submitted");
  });

  it("produces one transition and one invalid_transition across two approvals", async () => {
    seedApprovalRow("a");

    const first = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");
    const second = await decideTestimonial(db, "ebatt", "a", "approve", "u-op");

    expect(first).toEqual({ ok: true, status: "approved" });
    expect(second).toEqual({ ok: false, reason: "invalid_transition" });
    expect(decisionColumns("a").status).toBe("approved");
  });

  it("returns invalid_transition when the conditional UPDATE matches no row", async () => {
    seedApprovalRow("race");
    let flipped = false;
    const { db: raceDb } = createSqliteD1(sqlite, (sql) => {
      if (!flipped && /UPDATE\s+testimonials/i.test(sql)) {
        flipped = true;
        sqlite.exec(`UPDATE testimonials SET status = 'approved' WHERE id = 'race'`);
      }
    });

    const outcome = await decideTestimonial(raceDb, "ebatt", "race", "approve", "u-op");

    expect(flipped).toBe(true);
    expect(outcome).toEqual({ ok: false, reason: "invalid_transition" });
    expect(decisionColumns("race").status).toBe("approved");
  });

  it("computes the pinned fixture hash from the canonical content", async () => {
    const computed = await sha256Hex(canonicalContent(DEFAULT_BODY, DEFAULT_BYLINE, DEFAULT_FEATURES));
    expect(computed).toBe(PINNED_HASH);
  });
});

describe("featureTally", () => {
  it("counts each ticked feature once per row across the three statuses and returns all nine", async () => {
    seedTestimonial({
      id: "s1",
      status: "submitted",
      featuresTicked: JSON.stringify(["ieee485", "ieee485", "h2venting", "bogus", "ups"]),
    });
    seedTestimonial({
      id: "a1",
      status: "approved",
      decidedAt: "2026-12-03 09:00:00",
      featuresTicked: JSON.stringify(["ieee485", "pdf"]),
    });
    seedTestimonial({
      id: "d1",
      status: "declined",
      decidedAt: "2026-12-03 09:00:00",
      featuresTicked: JSON.stringify(["h2venting"]),
    });
    seedTestimonial({ id: "w1", status: "withdrawn", featuresTicked: null });

    const tally = await featureTally(db, "ebatt");

    expect(tally.map((entry) => entry.id)).toEqual(
      TESTIMONIAL_FEATURES.map((feature) => feature.id),
    );
    expect(tally.map((entry) => entry.label)).toEqual(
      TESTIMONIAL_FEATURES.map((feature) => feature.label),
    );
    expect(tally.map((entry) => entry.count)).toEqual([2, 2, 1, 0, 0, 0, 1, 0, 0]);
  });

  it("is tenant-scoped", async () => {
    seedTestimonial({ id: "home", featuresTicked: JSON.stringify(["ieee485"]) });
    seedTestimonial({
      id: "other",
      tenantId: "branded",
      featuresTicked: JSON.stringify(["ieee485", "h2venting"]),
    });

    const tally = await featureTally(db, "ebatt");
    const counts = new Map(tally.map((entry) => [entry.id, entry.count]));

    expect(counts.get("ieee485")).toBe(1);
    expect(counts.get("h2venting")).toBe(0);
  });
});
