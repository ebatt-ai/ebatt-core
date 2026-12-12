/**
 * EBATT-966 Sprint 3 — POST /api/v1/testimonials/mine/withdraw (SPEC §8.1 cases 50–56).
 *
 * The route runs for real over `node:sqlite` (migration 0131) through createSqliteD1, whose
 * `meta.changes` is the engine's real count — the withdrawn-because-nothing-changed cases depend
 * on it. Only the switch/home-tenant gate and `authenticateRequest` are mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { openSqlite, type SqliteDb } from "../../../../../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { sendsInWindow } from "@/lib/testimonials/store";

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

import { POST } from "../route";

const CTX = Symbol.for("__cloudflare-context__");
const USER_A = "ra966-user-a";

interface Row {
  [key: string]: unknown;
}

let sqlite: SqliteDb;
let db: D1Database;

function exec(sql: string): void {
  sqlite.exec(sql);
}

function query(sql: string): Row[] {
  return (sqlite.prepare(sql).all() as Row[]).map((row) => ({ ...row }));
}

function addRow(opts: {
  id: string;
  userId: string;
  status: string;
  submittedAt?: string;
  body?: string | null;
}): void {
  const submittedAt = opts.submittedAt ?? "datetime('now')";
  const body = opts.body === undefined ? "'An earlier body here.'" : opts.body === null ? "NULL" : `'${opts.body}'`;
  exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at)
     VALUES ('${opts.id}', 'ebatt', '${opts.userId}', ${body}, 'Sarah K.', 'initial', 0,
       '["ieee485"]', '["ieee485"]', 'h', 'testimonial-consent@1', '${opts.status}', ${submittedAt});`,
  );
}

function authFor(userId: string): Record<string, unknown> {
  return {
    success: true,
    context: { userId, tenantId: "ebatt", actor: { org: { name: "Meridian Energy" } } },
    tenant: { displayName: "eBatt.ai" },
  };
}

function withdraw(): Promise<Response> {
  return POST(new NextRequest("http://ebatt.ai/api/v1/testimonials/mine/withdraw", { method: "POST" }));
}

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function storedRow(id: string): Row | undefined {
  return query(`SELECT * FROM testimonials WHERE id = '${id}'`)[0];
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  exec(migrationSql("testimonials"));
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

describe("POST /api/v1/testimonials/mine/withdraw — the gate before auth", () => {
  it("50: switch off and a branded host answer 404 before auth; missing DB 503; no session 401", async () => {
    mocks.isTestimonialsEnabled.mockReturnValueOnce(false);
    const off = await withdraw();
    expect(off.status).toBe(404);

    mocks.isTestimonialsHomeTenant.mockResolvedValueOnce(false);
    const branded = await withdraw();
    expect(branded.status).toBe(404);
    expect(mocks.authenticateRequest).not.toHaveBeenCalled();

    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };
    const noDb = await withdraw();
    expect(noDb.status).toBe(503);

    (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: db } };
    mocks.authenticateRequest.mockResolvedValueOnce({
      success: false,
      error: "Authentication required. Please log in.",
      status: 401,
    });
    const noSession = await withdraw();
    expect(noSession.status).toBe(401);
  });
});

describe("POST /api/v1/testimonials/mine/withdraw — the C9 blanking", () => {
  it("51: no live row answers withdrawn false", async () => {
    const res = await withdraw();

    expect(res.status).toBe(200);
    expect((await body(res)).result).toEqual({ withdrawn: false });
  });

  it("52: a submitted row is blanked, marked withdrawn and keeps user_id and submitted_at", async () => {
    addRow({ id: "ra966-withdraw-1", userId: USER_A, status: "submitted", submittedAt: "'2026-12-10 00:00:00'" });
    const before = storedRow("ra966-withdraw-1");

    const res = await withdraw();

    expect(res.status).toBe(200);
    expect((await body(res)).result).toEqual({ withdrawn: true });
    const after = storedRow("ra966-withdraw-1");
    expect(after).toMatchObject({
      user_id: USER_A,
      submitted_at: before?.submitted_at,
      name_style: "initial",
      consent_version: "testimonial-consent@1",
      status: "withdrawn",
      body: null,
      byline: null,
      features_ticked: null,
      features_proven: null,
      content_sha256: null,
    });
    expect(after?.withdrawn_at).not.toBeNull();
  });

  it("53: an approved row is blanked the same way", async () => {
    addRow({ id: "ra966-withdraw-2", userId: USER_A, status: "approved" });

    const res = await withdraw();

    expect((await body(res)).result).toEqual({ withdrawn: true });
    expect(storedRow("ra966-withdraw-2")).toMatchObject({
      status: "withdrawn",
      body: null,
      byline: null,
      features_ticked: null,
      features_proven: null,
      content_sha256: null,
    });
  });

  it("54: a declined row is untouched and answers false", async () => {
    addRow({ id: "ra966-withdraw-3", userId: USER_A, status: "declined" });

    const res = await withdraw();

    expect((await body(res)).result).toEqual({ withdrawn: false });
    expect(storedRow("ra966-withdraw-3")).toMatchObject({
      status: "declined",
      body: "An earlier body here.",
    });
  });

  it("55: a second call answers withdrawn false", async () => {
    addRow({ id: "ra966-withdraw-4", userId: USER_A, status: "submitted" });

    const first = await withdraw();
    expect((await body(first)).result).toEqual({ withdrawn: true });
    const second = await withdraw();
    expect((await body(second)).result).toEqual({ withdrawn: false });
  });

  it("56: the withdrawn row still counts in the 30-day window, so the author can send again", async () => {
    addRow({ id: "ra966-withdraw-5", userId: USER_A, status: "submitted" });

    await withdraw();

    expect(await sendsInWindow(db, USER_A, "ebatt")).toBe(1);
  });
});
