/**
 * EBATT-966 Sprint 3 — GET /api/v1/testimonials/mine (SPEC §8.1 cases 38–49).
 *
 * The route runs for real over `node:sqlite` (migrations 0131 + 0120 and a minimal users table)
 * through createSqliteD1. Only the two boundaries are mocked: the switch/home-tenant gate and
 * `authenticateRequest`; the store, the envelope and `homeSectionIds` stay real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { openSqlite, type SqliteDb } from "../../../../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  isTestimonialsEnabled: vi.fn(),
  isTestimonialsHomeTenant: vi.fn(),
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/testimonials/switch", () => ({
  TESTIMONIALS_ENABLED_ENV: "TESTIMONIALS_ENABLED",
  isTestimonialsEnabled: mocks.isTestimonialsEnabled,
  isTestimonialsHomeTenant: mocks.isTestimonialsHomeTenant,
}));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: mocks.authenticateRequest,
}));

import { GET } from "../route";

const CTX = Symbol.for("__cloudflare-context__");
const USER_A = "ra966-user-a";
const USER_B = "ra966-user-b";
const USER_C = "ra966-user-c";

let sqlite: SqliteDb;
let db: D1Database;

function exec(sql: string): void {
  sqlite.exec(sql);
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
  decidedAt?: string;
  body?: string | null;
  byline?: string | null;
  featuresTicked?: string | null;
  tenantId?: string;
}): void {
  const submittedAt = opts.submittedAt ?? "datetime('now')";
  const decidedAt = opts.decidedAt === undefined ? "NULL" : `'${opts.decidedAt}'`;
  const body = opts.body === undefined
    ? "'An earlier body here.'"
    : opts.body === null ? "NULL" : `'${opts.body}'`;
  const byline = opts.byline === undefined
    ? "'Sarah K.'"
    : opts.byline === null ? "NULL" : `'${opts.byline}'`;
  const features = opts.featuresTicked === undefined
    ? '\'["ieee485"]\''
    : opts.featuresTicked === null ? "NULL" : `'${opts.featuresTicked}'`;
  exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at, decided_at)
     VALUES ('${opts.id}', '${opts.tenantId ?? "ebatt"}', '${opts.userId}', ${body}, ${byline},
       'initial', 0, ${features}, '["ieee485"]', 'h', 'testimonial-consent@1',
       '${opts.status}', ${submittedAt}, ${decidedAt});`,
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

function get(): Promise<Response> {
  return GET(new NextRequest("http://ebatt.ai/api/v1/testimonials/mine"));
}

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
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
  db = createSqliteD1(sqlite).db;
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: db } };

  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.isTestimonialsEnabled.mockReturnValue(true);
  mocks.isTestimonialsHomeTenant.mockResolvedValue(true);
  mocks.authenticateRequest.mockResolvedValue(authFor(USER_A));
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  sqlite.close();
});

describe("GET /api/v1/testimonials/mine — the gate before auth", () => {
  it("38: the switch off and a branded host each answer 200 {enabled:false} before auth", async () => {
    mocks.isTestimonialsEnabled.mockReturnValueOnce(false);
    const off = await get();
    expect(off.status).toBe(200);
    expect((await body(off)).result).toEqual({ enabled: false });

    mocks.isTestimonialsHomeTenant.mockResolvedValueOnce(false);
    const branded = await get();
    expect(branded.status).toBe(200);
    expect((await body(branded)).result).toEqual({ enabled: false });
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();
  });

  it("39: a missing DB answers 503; a missing session answers 401", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };
    const noDb = await get();
    expect(noDb.status).toBe(503);

    (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: db } };
    mocks.authenticateRequest.mockResolvedValueOnce({
      success: false,
      error: "Authentication required. Please log in.",
      status: 401,
    });
    const noSession = await get();
    expect(noSession.status).toBe(401);
  });
});

describe("GET /api/v1/testimonials/mine — eligibility and the record", () => {
  it("40: eligible, no live row → eligible, usedFeatures, prefill and live null", async () => {
    const res = await get();
    const result = (await body(res)).result as Record<string, unknown>;

    expect(result.enabled).toBe(true);
    expect(result.eligible).toBe(true);
    expect(result.usedFeatures).toEqual(["ieee485"]);
    expect(result.prefill).toEqual({
      firstName: "Sarah",
      lastInitial: "K",
      company: "Meridian Energy",
    });
    expect(result.live).toBeNull();
  });

  it("41: report-only events are ineligible; usedFeatures still include pdf", async () => {
    addUsage("ra966-evt-report", USER_B, "report.draft");
    mocks.authenticateRequest.mockResolvedValueOnce(authFor(USER_B));

    const res = await get();
    const result = (await body(res)).result as Record<string, unknown>;

    expect(result.eligible).toBe(false);
    expect(result.usedFeatures).toEqual(["pdf"]);
  });

  it("42: a submitted live row carries body/byline/features and showing false", async () => {
    addRow({ id: "ra966-live-1", userId: USER_A, status: "submitted" });

    const res = await get();
    const live = ((await body(res)).result as { live?: Record<string, unknown> }).live;

    expect(live).toMatchObject({
      status: "submitted",
      body: "An earlier body here.",
      byline: "Sarah K.",
      features: ["ieee485"],
      showing: false,
    });
  });

  it("43: an approved row among three approved has showing true", async () => {
    addRow({ id: "ra966-app-a", userId: USER_A, status: "approved", decidedAt: "2026-12-11 00:00:00" });
    addRow({ id: "ra966-app-b", userId: USER_B, status: "approved", decidedAt: "2026-12-10 23:58:00" });
    addRow({ id: "ra966-app-c", userId: USER_B, status: "approved", decidedAt: "2026-12-10 23:59:00" });

    const res = await get();
    const live = ((await body(res)).result as { live?: Record<string, unknown> }).live;

    expect(live?.status).toBe("approved");
    expect(live?.showing).toBe(true);
  });

  it("44: an approved row outside the newest six of seven has showing false", async () => {
    addRow({ id: "ra966-six-a", userId: USER_A, status: "approved", decidedAt: "2026-12-11 00:00:00" });
    for (let i = 1; i <= 6; i += 1) {
      addRow({
        id: `ra966-six-${i}`,
        userId: USER_B,
        status: "approved",
        decidedAt: `2026-12-11 00:0${i}:00`,
      });
    }

    const res = await get();
    const live = ((await body(res)).result as { live?: Record<string, unknown> }).live;

    expect(live?.status).toBe("approved");
    expect(live?.showing).toBe(false);
  });

  it("49: fewer than three approved rows makes showing false (the C16 minimum)", async () => {
    addRow({ id: "ra966-two-a", userId: USER_A, status: "approved", decidedAt: "2026-12-11 00:00:00" });
    addRow({ id: "ra966-two-b", userId: USER_B, status: "approved", decidedAt: "2026-12-10 23:58:00" });

    const res = await get();
    const live = ((await body(res)).result as { live?: Record<string, unknown> }).live;

    expect(live?.status).toBe("approved");
    expect(live?.showing).toBe(false);
  });

  it("45: a declined latest row is returned with status declined and showing false", async () => {
    addRow({ id: "ra966-declined-1", userId: USER_A, status: "declined" });

    const res = await get();
    const live = ((await body(res)).result as { live?: Record<string, unknown> }).live;

    expect(live).toMatchObject({ status: "declined", showing: false });
  });

  it("46: a withdrawn latest row reads live null", async () => {
    addRow({ id: "ra966-withdrawn-1", userId: USER_A, status: "withdrawn", body: null, byline: null });

    const res = await get();
    expect(((await body(res)).result as { live?: unknown }).live).toBeNull();
  });

  it("47: malformed stored feature JSON reads features []", async () => {
    addRow({
      id: "ra966-bad-features",
      userId: USER_A,
      status: "submitted",
      featuresTicked: "not json",
    });

    const res = await get();
    const live = ((await body(res)).result as { live?: Record<string, unknown> }).live;

    expect(live?.features).toEqual([]);
  });

  it("48: the prefill is the account's names and company, never the email", async () => {
    const res = await get();
    const result = (await body(res)).result as Record<string, unknown>;

    expect(result.prefill).toEqual({
      firstName: "Sarah",
      lastInitial: "K",
      company: "Meridian Energy",
    });
    expect(JSON.stringify(result)).not.toContain("ra966.invalid");
  });
});
