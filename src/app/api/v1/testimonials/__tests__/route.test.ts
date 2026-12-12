/**
 * EBATT-966 Sprint 2 — POST /api/v1/testimonials (SPEC §8.1 cases 22–37).
 *
 * The route runs for real over `node:sqlite` (migrations 0131 + 0120 and a minimal users table)
 * through createSqliteD1, whose `meta.changes` is the engine's real count. Only the four
 * boundaries are mocked: the switch/home-tenant gate, `authenticateRequest`, `loadRedactionTerms`
 * and `openTestimonialNotice`. The notice defaults to failure so no background DB write races a
 * test; case 36 uses a deferred promise to prove the 201 does not wait for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { openSqlite, type SqliteDb } from "../../../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  isTestimonialsEnabled: vi.fn(),
  isTestimonialsHomeTenant: vi.fn(),
  authenticateRequest: vi.fn(),
  loadRedactionTerms: vi.fn(),
  openTestimonialNotice: vi.fn(),
}));

vi.mock("@/lib/testimonials/switch", () => ({
  TESTIMONIALS_ENABLED_ENV: "TESTIMONIALS_ENABLED",
  isTestimonialsEnabled: mocks.isTestimonialsEnabled,
  isTestimonialsHomeTenant: mocks.isTestimonialsHomeTenant,
}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: mocks.authenticateRequest,
}));
vi.mock("@/lib/public-issues/terms", () => ({
  loadRedactionTerms: mocks.loadRedactionTerms,
}));
vi.mock("@/lib/testimonials/github-notice", () => ({
  openTestimonialNotice: mocks.openTestimonialNotice,
}));

import { POST } from "../route";

const CTX = Symbol.for("__cloudflare-context__");
const USER_A = "ra966-user-a";
const USER_B = "ra966-user-b";
const USER_C = "ra966-user-c";
const HASH_CASE_30 = "c20465d715e7452e272a9ab12878e477fd8fcb40c92d1da5abfcfd8ce0968f77";
const CLEAN_BODY = "A clean testimonial body long enough.";

interface Row {
  n?: unknown;
  [key: string]: unknown;
}

let sqlite: SqliteDb;
let db: D1Database;
let warnSpy: ReturnType<typeof vi.spyOn>;

function exec(sql: string): void {
  sqlite.exec(sql);
}

function query(sql: string): Row[] {
  return (sqlite.prepare(sql).all() as Row[]).map((row) => ({ ...row }));
}

function count(sql: string): number {
  return Number(query(sql)[0]?.n ?? 0);
}

function addUser(id: string, first: string, last: string, company: string): void {
  exec(
    `INSERT INTO users (id, email, first_name, last_name, company_name) VALUES
      ('${id}', '${id}@ra966.invalid', '${first}', '${last}', '${company}');`,
  );
}

function addUsage(id: string, userId: string, kind: string, synthetic = 0): void {
  exec(
    `INSERT INTO usage_events (id, kind, tenant_id, segment, user_id, synthetic) VALUES
      ('${id}', '${kind}', 'ebatt', 'test', '${userId}', ${synthetic});`,
  );
}

function addRow(opts: {
  id: string;
  userId: string;
  status: string;
  submittedAt?: string;
  tenantId?: string;
}): void {
  const submittedAt = opts.submittedAt ?? "datetime('now')";
  exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at)
     VALUES ('${opts.id}', '${opts.tenantId ?? "ebatt"}', '${opts.userId}', 'An earlier body here.',
       'Sarah K.', 'initial', 0, '["ieee485"]', '["ieee485"]', 'h', 'testimonial-consent@1',
       '${opts.status}', ${submittedAt});`,
  );
}

function authFor(userId: string): Record<string, unknown> {
  return {
    success: true,
    context: {
      userId,
      tenantId: "ebatt",
      actor: { org: { name: "Meridian Energy" } },
    },
    tenant: { displayName: "eBatt.ai" },
  };
}

function clean(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { body: CLEAN_BODY, nameStyle: "initial", consent: true, ...overrides };
}

function makeRequest(raw: string): NextRequest {
  return new NextRequest("http://ebatt.ai/api/v1/testimonials", {
    method: "POST",
    body: raw,
    headers: { "content-type": "application/json" },
  });
}

function submit(payload: unknown): Promise<Response> {
  return POST(makeRequest(typeof payload === "string" ? payload : JSON.stringify(payload)));
}

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function rowsFor(userId: string): number {
  return count(`SELECT COUNT(*) AS n FROM testimonials WHERE user_id = '${userId}'`);
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  exec(migrationSql("testimonials"));
  exec(migrationSql("usage-events"));
  exec(
    `CREATE TABLE users (
       id TEXT PRIMARY KEY, email TEXT, first_name TEXT, last_name TEXT, company_name TEXT
     );`,
  );
  addUser(USER_A, "Sarah", "Khan", "Meridian Energy");
  addUser(USER_B, "Ben", "Ortiz", "Ortiz Co");
  addUser(USER_C, "Cara", "Diaz", "");
  addUsage("ra966-evt-a", USER_A, "calc.ieee485");
  addUsage("ra966-evt-b", USER_B, "calc.ieee485");
  db = createSqliteD1(sqlite).db;
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: db } };

  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.isTestimonialsEnabled.mockReturnValue(true);
  mocks.isTestimonialsHomeTenant.mockResolvedValue(true);
  mocks.authenticateRequest.mockResolvedValue(authFor(USER_A));
  mocks.loadRedactionTerms.mockResolvedValue({ redact: [], abuse: [] });
  mocks.openTestimonialNotice.mockResolvedValue({ success: false, reason: "not_configured" });
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  warnSpy.mockRestore();
  sqlite.close();
});

describe("POST /api/v1/testimonials — the gate before auth", () => {
  it("22: the switch off answers 404 before the tenant check or auth", async () => {
    mocks.isTestimonialsEnabled.mockReturnValueOnce(false);

    const res = await submit(clean());

    expect(res.status).toBe(404);
    expect((await body(res)).success).toBe(false);
    expect(mocks.isTestimonialsHomeTenant).not.toHaveBeenCalled();
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });

  it("23: a branded host answers 404 before auth", async () => {
    mocks.isTestimonialsHomeTenant.mockResolvedValueOnce(false);

    const res = await submit(clean());

    expect(res.status).toBe(404);
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });

  it("24: a missing DB binding answers 503", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };

    const res = await submit(clean());

    expect(res.status).toBe(503);
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });

  it("24: a missing session answers 401", async () => {
    mocks.authenticateRequest.mockResolvedValueOnce({
      success: false,
      error: "Authentication required. Please log in.",
      status: 401,
    });

    const res = await submit(clean());

    expect(res.status).toBe(401);
    expect((await body(res)).success).toBe(false);
    expect(rowsFor(USER_A)).toBe(0);
  });
});

describe("POST /api/v1/testimonials — eligibility, live row and the 30-day limit", () => {
  it("25: a user with no non-synthetic calc.* event answers 403 and writes no row", async () => {
    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_C));

    const res = await submit(clean());

    expect(res.status).toBe(403);
    expect(rowsFor(USER_C)).toBe(0);
  });

  it("26: a live submitted row answers 409; an approved one too", async () => {
    addRow({ id: "ra966-row-1", userId: USER_A, status: "submitted" });
    const submitted = await submit(clean());
    expect(submitted.status).toBe(409);

    addRow({ id: "ra966-row-2", userId: USER_B, status: "approved" });
    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_B));
    const approved = await submit(clean());
    expect(approved.status).toBe(409);
  });

  it("26: a declined row is not live", async () => {
    addRow({ id: "ra966-row-3", userId: USER_A, status: "declined" });

    const res = await submit(clean());

    expect(res.status).toBe(201);
  });

  it("26: a withdrawn row is not live", async () => {
    addRow({ id: "ra966-row-4", userId: USER_A, status: "withdrawn" });

    const res = await submit(clean());

    expect(res.status).toBe(201);
  });

  it("27: three rows in 30 days answers 429", async () => {
    for (let i = 0; i < 3; i += 1) {
      addRow({ id: `ra966-count-${i}`, userId: USER_A, status: "withdrawn" });
    }

    const res = await submit(clean());

    expect(res.status).toBe(429);
    expect(rowsFor(USER_A)).toBe(3);
  });

  it("27: a row older than 30 days does not count", async () => {
    addRow({ id: "ra966-old-1", userId: USER_B, status: "withdrawn", submittedAt: "datetime('now','-40 days')" });
    addRow({ id: "ra966-recent-1", userId: USER_B, status: "withdrawn" });
    addRow({ id: "ra966-recent-2", userId: USER_B, status: "withdrawn" });
    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_B));

    const res = await submit(clean());

    expect(res.status).toBe(201);
  });
});

describe("POST /api/v1/testimonials — the body", () => {
  it("28: malformed JSON, bad lengths, false consent, unknown feature and bad styles answer 400", async () => {
    const cases = [
      "{not json",
      clean({ body: "x".repeat(19) }),
      clean({ body: ` ${"x".repeat(19)}` }),
      clean({ body: "x".repeat(601) }),
      clean({ consent: false }),
      clean({ featuresTicked: ["bogus"] }),
      clean({ nameStyle: "company" }),
      clean({ nameStyle: "role_country" }),
    ];

    for (const payload of cases) {
      const res = await submit(payload);
      expect(res.status, JSON.stringify(payload).slice(0, 80)).toBe(400);
    }
    expect(rowsFor(USER_A)).toBe(0);
  });

  it("29: a compliance claim answers 422 with a compliance match and writes no row", async () => {
    const res = await submit(clean({ body: "the design passed inspection first time" }));

    expect(res.status).toBe(422);
    const details = (await body(res)).error as { details?: { matches?: { class: string }[] } };
    expect(details.details?.matches?.some((match) => match.class === "compliance")).toBe(true);
    expect(rowsFor(USER_A)).toBe(0);
  });

  it("30: a clean body answers 201 and stores the row, byline, proven features and pinned hash", async () => {
    const res = await submit(clean({ featuresTicked: ["ieee485"] }));

    expect(res.status).toBe(201);
    const result = (await body(res)).result as { id: string; status: string };
    expect(result.status).toBe("submitted");
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    const row = query(`SELECT * FROM testimonials WHERE id = '${result.id}'`)[0];
    expect(row).toMatchObject({
      tenant_id: "ebatt",
      user_id: USER_A,
      body: CLEAN_BODY,
      byline: "Sarah K.",
      name_style: "initial",
      company_permission: 0,
      features_ticked: '["ieee485"]',
      features_proven: '["ieee485"]',
      content_sha256: HASH_CASE_30,
      consent_version: "testimonial-consent@1",
      status: "submitted",
      github_issue_number: null,
    });
    expect(row?.content_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("31: richer use proves a ticked pdf; an unprovable ticked assistant is stored but not proven", async () => {
    addUsage("ra966-evt-report", USER_B, "report.draft");
    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_B));

    const res = await submit(clean({ featuresTicked: ["pdf", "assistant"] }));

    expect(res.status).toBe(201);
    const result = (await body(res)).result as { id: string };
    const row = query(`SELECT * FROM testimonials WHERE id = '${result.id}'`)[0];
    expect(row?.features_ticked).toBe('["pdf","assistant"]');
    expect(row?.features_proven).toBe('["pdf"]');
  });

  it("32: the role_country and company bylines are exact; only company sets the permission", async () => {
    const role = await submit(clean({
      nameStyle: "role_country", role: "Engineering Manager", country: "Australia",
    }));
    expect(role.status).toBe(201);
    const roleRow = query(`SELECT * FROM testimonials WHERE user_id = '${USER_A}'`)[0];
    expect(roleRow?.byline).toBe("Engineering Manager, Australia");
    expect(roleRow?.company_permission).toBe(0);

    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_B));
    const company = await submit(clean({
      nameStyle: "company", companyPermission: true, company: "Acme Power",
    }));
    expect(company.status).toBe(201);
    const companyRow = query(`SELECT * FROM testimonials WHERE user_id = '${USER_B}'`)[0];
    expect(companyRow?.byline).toBe("Ben O., Acme Power");
    expect(companyRow?.company_permission).toBe(1);
  });

  it("33: the author's org and typed company are exempt; another listed name is refused", async () => {
    mocks.loadRedactionTerms.mockResolvedValue({
      redact: ["Meridian Energy", "Acme Power", "Otherco"],
      abuse: [],
    });

    const exempt = await submit(clean({
      nameStyle: "company",
      companyPermission: true,
      company: "Acme Power",
      body: "We at Meridian Energy compared Acme Power systems over a quarter.",
    }));
    expect(exempt.status).toBe(201);

    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_B));
    const refused = await submit(clean({ body: "We benchmarked Otherco throughout the project." }));
    expect(refused.status).toBe(422);
    expect(rowsFor(USER_B)).toBe(0);
  });

  it("34: a term-loader failure answers 503 and writes no row", async () => {
    mocks.loadRedactionTerms.mockRejectedValueOnce(new Error("terms unavailable"));

    const res = await submit(clean());

    expect(res.status).toBe(503);
    expect(rowsFor(USER_A)).toBe(0);
  });
});

describe("POST /api/v1/testimonials — the private notice", () => {
  it("35: a failed notice still answers 201, logs one line and leaves the issue number null", async () => {
    const res = await submit(clean());
    expect(res.status).toBe(201);
    const result = (await body(res)).result as { id: string };

    await vi.waitFor(() => expect(warnSpy).toHaveBeenCalledTimes(1));
    const logged = String(warnSpy.mock.calls[0]?.[0]);
    expect(JSON.parse(logged)).toEqual({
      event: "testimonial_notice_failed",
      reason: "not_configured",
    });
    for (const leaked of [CLEAN_BODY, "Sarah", "Khan", "ra966.invalid"]) {
      expect(logged).not.toContain(leaked);
    }
    const row = query(`SELECT github_issue_number FROM testimonials WHERE id = '${result.id}'`)[0];
    expect(row?.github_issue_number).toBeNull();
  });

  it("36: a successful notice writes its number in the background after the 201", async () => {
    let resolveNotice: (value: { success: true; issueNumber: number }) => void = () => {};
    const deferred = new Promise<{ success: true; issueNumber: number }>((resolve) => {
      resolveNotice = resolve;
    });
    mocks.openTestimonialNotice.mockReturnValueOnce(deferred);

    const res = await submit(clean());

    expect(res.status).toBe(201);
    const result = (await body(res)).result as { id: string };
    const before = query(`SELECT github_issue_number FROM testimonials WHERE id = '${result.id}'`)[0];
    expect(before?.github_issue_number).toBeNull();

    resolveNotice({ success: true, issueNumber: 77 });
    await vi.waitFor(() => {
      const row = query(`SELECT github_issue_number FROM testimonials WHERE id = '${result.id}'`)[0];
      expect(row?.github_issue_number).toBe(77);
    });
  });
});

describe("POST /api/v1/testimonials — order by outcome", () => {
  it("37: an ineligible user with a live row, three sends and a claim is 403, not 409/429/422", async () => {
    addRow({ id: "ra966-live-c", userId: USER_C, status: "submitted" });
    for (let i = 0; i < 3; i += 1) {
      addRow({ id: `ra966-send-c-${i}`, userId: USER_C, status: "withdrawn" });
    }
    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_C));

    const res = await submit(clean({ body: "the design passed inspection first time" }));

    expect(res.status).toBe(403);
  });

  it("37: a live row plus three sends is 409, not 429", async () => {
    addRow({ id: "ra966-live-a", userId: USER_A, status: "submitted" });
    addRow({ id: "ra966-send-a-1", userId: USER_A, status: "withdrawn" });
    addRow({ id: "ra966-send-a-2", userId: USER_A, status: "withdrawn" });

    const res = await submit(clean());

    expect(res.status).toBe(409);
  });

  it("37: switch on, home tenant false and no session is 404, not 401", async () => {
    mocks.isTestimonialsHomeTenant.mockResolvedValueOnce(false);
    mocks.authenticateRequest.mockResolvedValueOnce({
      success: false,
      error: "Authentication required.",
      status: 401,
    });

    const res = await submit(clean());

    expect(res.status).toBe(404);
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });
});
