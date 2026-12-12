/**
 * EBATT-721 Sprint 3 cases 1-9 and A7 (SPEC §4.6, §5 S3; plan §S3-5): `writeReview` over real
 * SQLite. Migrations 0100 and 0101 are applied to `:memory:` and read through the shared D1 adapter
 * (`./helpers/sqlite-d1`), so the single `INSERT … SELECT … ON CONFLICT … RETURNING` upsert, the
 * active-respondent guard, the `1`/`0`/NULL mapping of `model_change_occurred` and the
 * empty-to-NULL transform run on a real engine.
 *
 * Proves: the first PUT inserts one row with the operator in `call_held_by` and `recorded_by`; a
 * second PUT updates the same row and moves `updated_at` while `id`/`created_at` stay; `call: null`
 * clears the call; `modelChangeOccurred` maps 1/0/NULL; empty and whitespace-only text stores NULL;
 * the shipped schema refuses bad dates, media, payment forms, unknown keys and over-long text; A7
 * refuses a future call date; a missing response or a withdrawn respondent writes nothing; and a
 * review is accepted on an `in_progress` response (E5). Does NOT prove the route's auth chain
 * (admin-interview-review-route.test.ts) or the Worker's D1 engine (Sprint 5's probe).
 *
 * Fixtures are synthetic (`ra721-*`, A1); no snapshot assertion anywhere (A1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";

vi.mock("server-only", () => ({}));   // review-writer → response-detail → content/question-tags.ts

import { reviewBodySchema, writeReview, type ReviewBody } from "@/lib/interviews/review-writer";

type Row = Record<string, unknown>;

const OPERATOR = "u-ra721-operator";

/** A valid body for the happy path; every field non-empty so the round-trip is not over NULLs. */
const FULL_BODY: ReviewBody = {
  call: { heldAt: "2026-11-14", medium: "phone", notes: "RA synthetic call note" },
  closingPaymentForm: "per_lead",
  closingNoNumber: "RA721-NO-1",
  surprised: "RA synthetic surprise",
  modelChangeOccurred: false,
  modelChangeNote: "RA synthetic model note",
};

let handle: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  handle.exec(migrationSql("interview-capture-core"));
  handle.exec(migrationSql("interview-capture-transcript-artefacts"));
  d1 = createSqliteD1(handle).db;
});

afterEach(() => {
  handle.close();
});

// ---------------------------------------------------------------- seed helpers

/** One bound INSERT; the column names are constants of this file, never caller text. */
async function insert(table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
  await d1.prepare(sql).bind(...Object.values(row)).run();
}

const seedCohort = (id: string, guideId = "A4"): Promise<void> =>
  insert("interview_cohorts", {
    id, kind: "invited", guide_id: guideId, name: `RA 721 cohort ${id}`, created_by: OPERATOR,
  });

interface RespondentSeed {
  id: string;
  cohortId: string;
  status?: string;
}

const seedRespondent = (seed: RespondentSeed): Promise<void> =>
  insert("interview_respondents", {
    id: seed.id,
    cohort_id: seed.cohortId,
    invitation_id: null,
    source: "invitation",
    email: `${seed.id}@e2e.invalid`,
    person_name: "RA 721 Synthetic Person",
    organisation_name: "RA 721 Synthetic Firm",
    role_title: "Synthetic Engineer",
    channel_role: "installer",
    country: "GB",
    sectors_json: null,
    status: seed.status ?? "active",
  });

interface ResponseSeed {
  id: string;
  respondentId: string;
  guideId?: string;
  status?: string;
  startedAt?: string;
  completedAt?: string | null;
}

const seedResponse = (seed: ResponseSeed): Promise<void> =>
  insert("interview_responses", {
    id: seed.id,
    respondent_id: seed.respondentId,
    kind: "interview",
    guide_id: seed.guideId ?? "A4",
    bank_version: `${seed.guideId ?? "A4"}@2`,
    mode: "form",
    status: seed.status ?? "complete",
    completion_basis: seed.status === undefined || seed.status === "complete" ? "respondent_submitted" : null,
    started_at: seed.startedAt ?? "2026-11-10 09:00:00",
    completed_at: seed.completedAt ?? (seed.status === undefined || seed.status === "complete"
      ? "2026-11-10 09:30:00" : null),
  });

/** One complete A4@2 response for an active respondent. */
async function seedA4Response(id = "iex-ra721-a4", status = "complete"): Promise<void> {
  await seedCohort("icoh-ra721-1");
  await seedRespondent({ id: "irsp-ra721-1", cohortId: "icoh-ra721-1" });
  await seedResponse({ id, respondentId: "irsp-ra721-1", status });
}

/** The raw review row, so `0`/`1`/NULL and empty-vs-NULL are asserted, not only the mapped record. */
async function readReview(responseId: string): Promise<Row | null> {
  return d1.prepare("SELECT * FROM interview_reviews WHERE response_id = ?1").bind(responseId).first<Row>();
}

async function countReviews(): Promise<number> {
  const row = await d1.prepare("SELECT COUNT(*) AS n FROM interview_reviews").first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/** A body through the shipped schema, so the transforms (trim, emptyToNull) apply. */
function parseBody(overrides: Partial<ReviewBody>): ReviewBody {
  return reviewBodySchema.parse({ ...FULL_BODY, ...overrides });
}

// ---------------------------------------------------------------- cases

describe("writeReview (EBATT-721 Sprint 3)", () => {
  it("case 1: a first PUT inserts one row with the operator as call holder and recorder", async () => {
    await seedA4Response();

    const review = await writeReview(d1, "iex-ra721-a4", FULL_BODY, OPERATOR);

    expect(review).not.toBeNull();
    expect(review).toMatchObject({
      responseId: "iex-ra721-a4",
      callHeldAt: "2026-11-14",
      callHeldBy: OPERATOR,
      callMedium: "phone",
      callNotes: "RA synthetic call note",
      closingPaymentForm: "per_lead",
      closingNoNumber: "RA721-NO-1",
      surprisedText: "RA synthetic surprise",
      modelChangeOccurred: false,
      modelChangeNote: "RA synthetic model note",
      recordedBy: OPERATOR,
    });
    expect(await countReviews()).toBe(1);
    const raw = await readReview("iex-ra721-a4");
    expect(raw?.model_change_occurred).toBe(0);
  });

  it("case 2: a second PUT updates the same row, replaces every field and moves updated_at", async () => {
    await seedA4Response();
    const first = await writeReview(d1, "iex-ra721-a4", FULL_BODY, OPERATOR);
    // Deterministic: pin updated_at between the writes, never compare against the wall clock.
    await d1.prepare("UPDATE interview_reviews SET updated_at = '2020-01-01 00:00:00' WHERE response_id = ?1")
      .bind("iex-ra721-a4").run();

    const second = await writeReview(d1, "iex-ra721-a4", {
      call: { heldAt: "2026-11-15", medium: "video", notes: "RA synthetic second call" },
      closingPaymentForm: "none",
      closingNoNumber: "RA721-NO-2",
      surprised: "RA synthetic second surprise",
      modelChangeOccurred: true,
      modelChangeNote: "RA synthetic second note",
    }, OPERATOR);

    expect(await countReviews()).toBe(1);
    expect(second).toMatchObject({
      id: first!.id,
      createdAt: first!.createdAt,
      callHeldAt: "2026-11-15",
      callMedium: "video",
      closingPaymentForm: "none",
      closingNoNumber: "RA721-NO-2",
      modelChangeOccurred: true,
    });
    const raw = await readReview("iex-ra721-a4");
    expect(raw?.updated_at).not.toBe("2020-01-01 00:00:00");
  });

  it("case 3: call: null clears the call columns while recorded_by stays the operator", async () => {
    await seedA4Response();
    await writeReview(d1, "iex-ra721-a4", FULL_BODY, OPERATOR);

    await writeReview(d1, "iex-ra721-a4", parseBody({ call: null }), OPERATOR);

    const raw = await readReview("iex-ra721-a4");
    expect(raw?.call_held_at).toBeNull();
    expect(raw?.call_held_by).toBeNull();
    expect(raw?.call_medium).toBeNull();
    expect(raw?.call_notes).toBeNull();
    expect(raw?.recorded_by).toBe(OPERATOR);
    expect(raw?.surprised_text).toBe("RA synthetic surprise");
  });

  it("case 4: modelChangeOccurred maps true / false / null to 1 / 0 / NULL", async () => {
    await seedA4Response();

    const yes = await writeReview(d1, "iex-ra721-a4", parseBody({ modelChangeOccurred: true }), OPERATOR);
    expect(yes?.modelChangeOccurred).toBe(true);
    expect((await readReview("iex-ra721-a4"))?.model_change_occurred).toBe(1);

    const no = await writeReview(d1, "iex-ra721-a4", parseBody({ modelChangeOccurred: false }), OPERATOR);
    expect(no?.modelChangeOccurred).toBe(false);
    expect((await readReview("iex-ra721-a4"))?.model_change_occurred).toBe(0);

    const unknown = await writeReview(d1, "iex-ra721-a4", parseBody({ modelChangeOccurred: null }), OPERATOR);
    expect(unknown?.modelChangeOccurred).toBeNull();
    expect((await readReview("iex-ra721-a4"))?.model_change_occurred).toBeNull();
  });

  it("case 5: empty and whitespace-only text stores NULL; over-long text fails the schema", async () => {
    await seedA4Response();

    await writeReview(d1, "iex-ra721-a4", parseBody({ closingNoNumber: "", surprised: "   " }), OPERATOR);

    const raw = await readReview("iex-ra721-a4");
    expect(raw?.closing_no_number).toBeNull();
    expect(raw?.surprised_text).toBeNull();
    expect(reviewBodySchema.safeParse({ ...FULL_BODY, surprised: "x".repeat(4_001) }).success).toBe(false);
    expect(reviewBodySchema.safeParse({ ...FULL_BODY, closingNoNumber: "x".repeat(201) }).success).toBe(false);
  });

  it("case 6: the schema refuses bad dates, media, payment forms and unknown keys at both levels", async () => {
    expect(reviewBodySchema.safeParse({
      ...FULL_BODY, call: { heldAt: "2026-02-30", medium: "phone", notes: null },
    }).success).toBe(false);
    expect(reviewBodySchema.safeParse({
      ...FULL_BODY, call: { heldAt: "16/11/2026", medium: "phone", notes: null },
    }).success).toBe(false);
    expect(reviewBodySchema.safeParse({
      ...FULL_BODY, call: { heldAt: "2026-11-14", medium: "email", notes: null },
    }).success).toBe(false);
    expect(reviewBodySchema.safeParse({ ...FULL_BODY, closingPaymentForm: "invoice" }).success).toBe(false);
    expect(reviewBodySchema.safeParse({
      ...FULL_BODY, call: { heldAt: "2026-11-14", medium: "phone", notes: null, surprise: 1 },
    }).success).toBe(false);
    expect(reviewBodySchema.safeParse({ ...FULL_BODY, surprise: 1 }).success).toBe(false);
  });

  it("case 6b (A7): a far-future call date is refused; an old date passes", async () => {
    const future = reviewBodySchema.safeParse({
      ...FULL_BODY, call: { heldAt: "2999-12-31", medium: "phone", notes: null },
    });
    expect(future.success).toBe(false);
    if (!future.success) {
      expect(future.error.issues.map((issue) => issue.path.join("."))).toContain("call.heldAt");
    }
    expect(reviewBodySchema.safeParse({
      ...FULL_BODY, call: { heldAt: "2020-01-01", medium: "phone", notes: null },
    }).success).toBe(true);
  });

  it("case 7: a missing response id writes nothing", async () => {
    await seedA4Response();

    const review = await writeReview(d1, "iex-ra721-missing", FULL_BODY, OPERATOR);

    expect(review).toBeNull();
    expect(await countReviews()).toBe(0);
  });

  it("case 8: a withdrawn respondent writes nothing", async () => {
    await seedCohort("icoh-ra721-1");
    await seedRespondent({ id: "irsp-ra721-withdrawn", cohortId: "icoh-ra721-1", status: "withdrawn" });
    await seedResponse({ id: "iex-ra721-withdrawn", respondentId: "irsp-ra721-withdrawn" });

    const review = await writeReview(d1, "iex-ra721-withdrawn", FULL_BODY, OPERATOR);

    expect(review).toBeNull();
    expect(await countReviews()).toBe(0);
  });

  it("case 9 (E5): an in_progress response accepts a review", async () => {
    await seedA4Response("iex-ra721-in-progress", "in_progress");

    const review = await writeReview(d1, "iex-ra721-in-progress", FULL_BODY, OPERATOR);

    expect(review).not.toBeNull();
    expect(review?.responseId).toBe("iex-ra721-in-progress");
    expect(await countReviews()).toBe(1);
  });
});
