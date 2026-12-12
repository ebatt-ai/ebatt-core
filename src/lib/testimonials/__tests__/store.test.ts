/**
 * EBATT-966 Sprint 1 — the testimonial store over real SQLite (SPEC §8.1 cases 4–16).
 *
 * The two shipped migrations (`0131_testimonials`, `0120_usage-events`) and a minimal `users`
 * table run through `scripts/lib/local-d1-sqlite.ts`, wrapped by `createSqliteD1`, whose `run()`
 * reports the engine's real `meta.changes` — the in-test adapter of reconcile.test.ts returns
 * `meta: {}` and would make the withdrawal's boolean vacuous.
 *
 * The 30-day cases insert their `submitted_at` with SQL datetime offsets relative to the query's
 * own clock; nothing here asserts against the wall clock.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  attachNoticeNumber,
  authorPrefill,
  contentSha256,
  homeSectionIds,
  insertTestimonial,
  latestTestimonial,
  liveTestimonial,
  parseFeatureIds,
  readCalculatorUse,
  sendsInWindow,
  usedFeatureIds,
  withdrawLiveTestimonial,
} from "../store";
import { TESTIMONIAL_CONSENT_VERSION } from "../types";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

/** The columns `authorPrefill` reads; the store never touches email or any other user column. */
const USERS_TABLE = `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT,
    first_name TEXT,
    last_name TEXT,
    company_name TEXT
  );
`;

let sqlite: SqliteDb;
let db: D1Database;
let usageSeq = 0;

const quote = (value: string | null): string =>
  value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

const rowById = (id: string): Row => rows(`SELECT * FROM testimonials WHERE id = ${quote(id)}`)[0];

function seedUsage(
  userId: string,
  kind: string,
  synthetic: 0 | 1 = 0,
): void {
  usageSeq += 1;
  sqlite.exec(
    `INSERT INTO usage_events (id, kind, tenant_id, user_id, segment, synthetic)
     VALUES (${quote(`ue-${usageSeq}`)}, ${quote(kind)}, 't1', ${quote(userId)}, 'external', ${synthetic})`,
  );
}

interface SeedTestimonial {
  id: string;
  userId?: string;
  tenantId?: string;
  status?: string;
  /** A raw SQL expression for submitted_at, e.g. `datetime('now','-5 days')`. */
  submittedAtSql?: string;
  decidedAt?: string | null;
  body?: string | null;
  byline?: string | null;
  nameStyle?: string;
  companyPermission?: 0 | 1;
  featuresTicked?: string | null;
  featuresProven?: string | null;
  contentSha256?: string | null;
  githubIssueNumber?: number | null;
}

function seedTestimonial(row: SeedTestimonial): void {
  const values = [
    quote(row.id),
    quote(row.tenantId ?? "t1"),
    quote(row.userId ?? "u1"),
    quote(row.body === undefined ? "A clean testimonial body long enough." : row.body),
    quote(row.byline === undefined ? "Sarah K." : row.byline),
    quote(row.nameStyle ?? "initial"),
    String(row.companyPermission ?? 0),
    quote(row.featuresTicked === undefined ? JSON.stringify(["ieee485"]) : row.featuresTicked),
    quote(row.featuresProven === undefined ? JSON.stringify(["ieee485"]) : row.featuresProven),
    quote(row.contentSha256 === undefined ? "a".repeat(64) : row.contentSha256),
    quote(TESTIMONIAL_CONSENT_VERSION),
    quote(row.status ?? "submitted"),
    row.submittedAtSql ?? "datetime('now')",
    quote(row.decidedAt ?? null),
    "NULL",
    "NULL",
    row.githubIssueNumber === undefined || row.githubIssueNumber === null
      ? "NULL"
      : String(row.githubIssueNumber),
  ];
  sqlite.exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at, decided_at,
        decided_by, withdrawn_at, github_issue_number)
     VALUES (${values.join(", ")})`,
  );
}

beforeEach(() => {
  usageSeq = 0;
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("testimonials"));
  sqlite.exec(migrationSql("usage-events"));
  sqlite.exec(USERS_TABLE);
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("readCalculatorUse", () => {
  it("is eligible for a non-synthetic calc.* event", async () => {
    seedUsage("u1", "calc.ieee485");

    expect(await readCalculatorUse(db, "u1")).toEqual({
      eligible: true,
      kinds: ["calc.ieee485"],
    });
  });

  it("is not eligible for synthetic-only or report-only events", async () => {
    seedUsage("u1", "calc.ieee485", 1);
    seedUsage("u2", "report.draft");

    expect(await readCalculatorUse(db, "u1")).toEqual({ eligible: false, kinds: [] });
    expect(await readCalculatorUse(db, "u2")).toEqual({
      eligible: false,
      kinds: ["report.draft"],
    });
  });

  it("returns distinct non-synthetic kinds and excludes synthetic rows", async () => {
    seedUsage("u1", "calc.ieee485");
    seedUsage("u1", "calc.ieee485");
    seedUsage("u1", "report.draft");
    seedUsage("u1", "calc.ups", 1);

    expect(await readCalculatorUse(db, "u1")).toEqual({
      eligible: true,
      kinds: ["calc.ieee485", "report.draft"],
    });
  });
});

describe("usedFeatureIds", () => {
  it("maps kinds to feature ids in the feature-list order", () => {
    expect(usedFeatureIds(["report.submission", "calc.ups", "calc.ieee485"]))
      .toEqual(["ieee485", "ups", "pdf"]);
  });

  it("never returns assistant or search, which prove no usage kind", () => {
    expect(usedFeatureIds(["calc.ieee485", "assistant", "search"])).toEqual(["ieee485"]);
  });
});

describe("liveTestimonial", () => {
  it("returns the newest submitted or approved row, and null when neither exists", async () => {
    seedTestimonial({ id: "tt-declined", status: "declined", submittedAtSql: "datetime('now')" });
    seedTestimonial({ id: "tt-withdrawn", status: "withdrawn", submittedAtSql: "datetime('now')" });
    expect(await liveTestimonial(db, "u1", "t1")).toBeNull();

    seedTestimonial({
      id: "tt-old",
      status: "submitted",
      submittedAtSql: "datetime('now','-2 days')",
    });
    seedTestimonial({
      id: "tt-new",
      status: "approved",
      submittedAtSql: "datetime('now','-1 days')",
    });
    expect((await liveTestimonial(db, "u1", "t1"))?.id).toBe("tt-new");
  });
});

describe("latestTestimonial", () => {
  it("returns the newest row of any status, tenant-scoped", async () => {
    seedTestimonial({
      id: "tt-submitted",
      status: "submitted",
      submittedAtSql: "datetime('now','-3 days')",
    });
    seedTestimonial({
      id: "tt-declined",
      status: "declined",
      submittedAtSql: "datetime('now','-1 days')",
    });
    seedTestimonial({
      id: "tt-other-tenant",
      tenantId: "t2",
      status: "approved",
      submittedAtSql: "datetime('now')",
    });

    expect((await latestTestimonial(db, "u1", "t1"))?.id).toBe("tt-declined");
  });
});

describe("sendsInWindow", () => {
  it("counts 30-day rows of every status and excludes older rows", async () => {
    seedTestimonial({ id: "tt-a", status: "submitted", submittedAtSql: "datetime('now','-1 days')" });
    seedTestimonial({ id: "tt-b", status: "withdrawn", submittedAtSql: "datetime('now','-10 days')" });
    seedTestimonial({ id: "tt-c", status: "declined", submittedAtSql: "datetime('now','-29 days')" });
    seedTestimonial({ id: "tt-old", status: "submitted", submittedAtSql: "datetime('now','-31 days')" });
    seedTestimonial({ id: "tt-ancient", status: "submitted", submittedAtSql: "datetime('now','-400 days')" });
    seedTestimonial({
      id: "tt-other-tenant",
      tenantId: "t2",
      status: "submitted",
      submittedAtSql: "datetime('now','-1 days')",
    });

    expect(await sendsInWindow(db, "u1", "t1")).toBe(3);
  });
});

describe("insertTestimonial", () => {
  it("writes the JSON columns, the flag, the consent version and a submitted row", async () => {
    await insertTestimonial(db, {
      id: "tt-insert",
      tenantId: "t1",
      userId: "u1",
      body: "A clean testimonial body long enough.",
      byline: "Sarah K.",
      nameStyle: "company",
      companyPermission: true,
      featuresTicked: ["ieee485", "pdf"],
      featuresProven: ["ieee485"],
      contentSha256: "c".repeat(64),
    });

    const row = rowById("tt-insert");
    expect(row).toMatchObject({
      body: "A clean testimonial body long enough.",
      byline: "Sarah K.",
      name_style: "company",
      company_permission: 1,
      features_ticked: JSON.stringify(["ieee485", "pdf"]),
      features_proven: JSON.stringify(["ieee485"]),
      content_sha256: "c".repeat(64),
      consent_version: TESTIMONIAL_CONSENT_VERSION,
      status: "submitted",
    });
    expect(typeof row.submitted_at).toBe("string");
    expect(String(row.submitted_at)).not.toBe("");
  });
});

describe("attachNoticeNumber", () => {
  it("writes the issue number to the matching user's row only", async () => {
    seedTestimonial({ id: "tt-mine" });
    seedTestimonial({ id: "tt-theirs", userId: "u2" });

    await attachNoticeNumber(db, "tt-mine", "u1", 4242);
    await attachNoticeNumber(db, "tt-theirs", "u1", 99);

    const stored = rows(
      "SELECT id, github_issue_number FROM testimonials ORDER BY id",
    );
    expect(stored).toEqual([
      { id: "tt-mine", github_issue_number: 4242 },
      { id: "tt-theirs", github_issue_number: null },
    ]);
  });
});

describe("withdrawLiveTestimonial", () => {
  it("blanks the five columns, marks withdrawn, keeps ids and dates, and is idempotent", async () => {
    seedTestimonial({
      id: "tt-live",
      status: "submitted",
      submittedAtSql: "datetime('now','-3 days')",
      body: "Words that must be blanked.",
      byline: "Sarah K., Meridian Energy",
      nameStyle: "company",
      companyPermission: 1,
      featuresTicked: JSON.stringify(["ieee485", "pdf"]),
      featuresProven: JSON.stringify(["ieee485"]),
      contentSha256: "d".repeat(64),
    });
    const submittedAt = rowById("tt-live").submitted_at as string;

    expect(await withdrawLiveTestimonial(db, "u1", "t1")).toBe(true);

    const row = rowById("tt-live");
    expect(row.body).toBeNull();
    expect(row.byline).toBeNull();
    expect(row.features_ticked).toBeNull();
    expect(row.features_proven).toBeNull();
    expect(row.content_sha256).toBeNull();
    expect(row.status).toBe("withdrawn");
    expect(typeof row.withdrawn_at).toBe("string");
    expect(row.user_id).toBe("u1");
    expect(row.name_style).toBe("company");
    expect(row.company_permission).toBe(1);
    expect(row.consent_version).toBe(TESTIMONIAL_CONSENT_VERSION);
    expect(row.submitted_at).toBe(submittedAt);
    expect(rows("SELECT COUNT(*) AS n FROM testimonials")[0].n).toBe(1);

    expect(await withdrawLiveTestimonial(db, "u1", "t1")).toBe(false);
  });
});

describe("authorPrefill", () => {
  it("trims the names, uppercases the last initial and returns the company, never the email", async () => {
    sqlite.exec(
      `INSERT INTO users (id, email, first_name, last_name, company_name)
       VALUES ('u1', 'sarah@example.com', ' Sarah ', 'khan', ' Meridian Energy ')`,
    );
    sqlite.exec(
      `INSERT INTO users (id, email, first_name, last_name, company_name)
       VALUES ('u2', 'ben@example.com', NULL, NULL, NULL)`,
    );

    expect(await authorPrefill(db, "u1")).toEqual({
      firstName: "Sarah",
      lastInitial: "K",
      company: "Meridian Energy",
    });
    expect(await authorPrefill(db, "u2")).toEqual({
      firstName: null,
      lastInitial: null,
      company: null,
    });
    expect(await authorPrefill(db, "missing")).toEqual({
      firstName: null,
      lastInitial: null,
      company: null,
    });
  });
});

describe("parseFeatureIds", () => {
  it("returns known ids and drops malformed JSON, non-arrays and unknown ids", () => {
    expect(parseFeatureIds(JSON.stringify(["ieee485", "bogus", "pdf"]))).toEqual([
      "ieee485",
      "pdf",
    ]);
    expect(parseFeatureIds("not json")).toEqual([]);
    expect(parseFeatureIds('{"a":1}')).toEqual([]);
    expect(parseFeatureIds('[1,"pdf"]')).toEqual(["pdf"]);
    expect(parseFeatureIds(null)).toEqual([]);
  });
});

describe("homeSectionIds", () => {
  it("returns [] below three approved rows", async () => {
    seedTestimonial({ id: "aa-1", status: "approved", decidedAt: "2026-01-01 00:00:00" });
    seedTestimonial({ id: "aa-2", status: "approved", decidedAt: "2026-01-02 00:00:00" });

    expect(await homeSectionIds(db, "t1")).toEqual([]);
  });

  it("returns all three at three approved rows", async () => {
    seedTestimonial({ id: "aa-1", status: "approved", decidedAt: "2026-01-01 00:00:00" });
    seedTestimonial({ id: "aa-2", status: "approved", decidedAt: "2026-01-02 00:00:00" });
    seedTestimonial({ id: "aa-3", status: "approved", decidedAt: "2026-01-03 00:00:00" });

    expect(await homeSectionIds(db, "t1")).toEqual(["aa-3", "aa-2", "aa-1"]);
  });

  it("returns the newest six of seven, ordered by decided_at DESC", async () => {
    for (let day = 1; day <= 7; day += 1) {
      seedTestimonial({
        id: `aa-${day}`,
        status: "approved",
        decidedAt: `2026-01-0${day} 00:00:00`,
      });
    }

    expect(await homeSectionIds(db, "t1")).toEqual([
      "aa-7", "aa-6", "aa-5", "aa-4", "aa-3", "aa-2",
    ]);
  });

  it("returns approved rows only and is tenant-scoped", async () => {
    seedTestimonial({ id: "aa-1", status: "approved", decidedAt: "2026-01-01 00:00:00" });
    seedTestimonial({ id: "aa-2", status: "approved", decidedAt: "2026-01-02 00:00:00" });
    seedTestimonial({ id: "aa-3", status: "approved", decidedAt: "2026-01-03 00:00:00" });
    seedTestimonial({ id: "aa-submitted", status: "submitted", decidedAt: "2026-01-04 00:00:00" });
    seedTestimonial({ id: "aa-withdrawn", status: "withdrawn", decidedAt: "2026-01-05 00:00:00" });
    seedTestimonial({
      id: "aa-other-tenant",
      tenantId: "t2",
      status: "approved",
      decidedAt: "2026-01-06 00:00:00",
    });

    expect(await homeSectionIds(db, "t1")).toEqual(["aa-3", "aa-2", "aa-1"]);
  });
});

describe("contentSha256", () => {
  it("pins the canonical digest from SPEC §8.1 case 16", async () => {
    expect(
      await contentSha256("A clean testimonial body long enough.", "Sarah K.", ["ieee485"]),
    ).toBe("c20465d715e7452e272a9ab12878e477fd8fcb40c92d1da5abfcfd8ce0968f77");
  });
});
