/**
 * EBATT-885 Sprint 1 — POST /api/v1/vendor/statements/unsubscribe.
 *
 * Real route, real rolling-window limiter, real SQLite (migrations 0121 + 0122) through the
 * D1-shaped adapter. Only the global Workers context is supplied by the test. Proves the
 * 303/429 answers, the single-row effect, the no-PII rule, and that neither statements
 * switch gates the route.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { openSqlite, type SqliteDb } from "../../../../../../../../scripts/lib/local-d1-sqlite";
import {
  createSqliteD1,
  migrationSql,
} from "../../../../../../../../src/__tests__/interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";

const NOTICE_ID = "sn_11111111-1111-4111-8111-111111111111";
const UNKNOWN_ID = "sn_00000000-0000-4000-8000-000000000000";
const CTX = Symbol.for("__cloudflare-context__");
const ROUTE_PATH = join(
  process.cwd(),
  "src/app/api/v1/vendor/statements/unsubscribe/route.ts",
);

type Row = Record<string, unknown>;

let sqlite: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

const optOutCount = (): number =>
  Number(rows("SELECT COUNT(*) AS n FROM statement_notice_optouts")[0]?.n ?? 0);

function request(body: string, ip = "203.0.113.7"): NextRequest {
  return new NextRequest("http://localhost/api/v1/vendor/statements/unsubscribe", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "cf-connecting-ip": ip,
    },
  });
}

const form = (n?: string): string =>
  new URLSearchParams(n === undefined ? {} : { n }).toString();

beforeEach(() => {
  vi.restoreAllMocks();
  _resetRollingWindow();
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("vendor-statements"));
  sqlite.exec(migrationSql("statement-notice-optouts"));
  sqlite.exec(`
    INSERT INTO statement_notices (id, vendor_kind, vendor_ref, period, claimed_at)
    VALUES ('${NOTICE_ID}', 'org', 'org_a', '2026-11', '2026-12-01T00:00:00Z');
  `);
  db = createSqliteD1(sqlite).db;
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: db } };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  _resetRollingWindow();
  sqlite.close();
});

describe("POST /api/v1/vendor/statements/unsubscribe", () => {
  it("1: a valid id redirects with 303 to ?done=1 and writes one row", async () => {
    const { POST } = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    const res = await POST(request(form(NOTICE_ID)));

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/\/vendor\/statements\/unsubscribe\?done=1$/);
    expect(optOutCount()).toBe(1);
  });

  it("2: the same id again still redirects to ?done=1 with one row", async () => {
    const { POST } = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    await POST(request(form(NOTICE_ID)));
    const res = await POST(request(form(NOTICE_ID)));

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/\/vendor\/statements\/unsubscribe\?done=1$/);
    expect(optOutCount()).toBe(1);
  });

  it("3: an unknown well-formed id redirects to ?invalid=1 and writes nothing", async () => {
    const { POST } = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    const res = await POST(request(form(UNKNOWN_ID)));

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/\/vendor\/statements\/unsubscribe\?invalid=1$/);
    expect(optOutCount()).toBe(0);
  });

  it("4: a missing or malformed n redirects to ?invalid=1 with no row", async () => {
    const { POST } = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    const missing = await POST(request(form()));
    const malformed = await POST(request(form("not-an-id")));

    for (const res of [missing, malformed]) {
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toMatch(/\/vendor\/statements\/unsubscribe\?invalid=1$/);
    }
    expect(optOutCount()).toBe(0);
  });

  it("5: the 31st request from one IP in the window is 429 in the shipped envelope", async () => {
    const { POST } = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    for (let i = 0; i < 30; i += 1) {
      const admitted = await POST(request(form("")));
      expect(admitted.status).toBe(303);
    }

    const res = await POST(request(form("")));
    const body = await res.json();

    expect(res.status).toBe(429);
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("rate_limit_exceeded");
  });

  it("6: no response text or header and no log line carries an address, an org user id or the vendor ref", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { POST } = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    const res = await POST(request(form(NOTICE_ID)));
    const text = await res.text();
    const headers: string[] = [];
    res.headers.forEach((value) => headers.push(value));

    for (const value of [text, ...headers]) {
      expect(value).not.toContain("@");
      expect(value).not.toContain("org_u_");
      expect(value).not.toContain("org_a");
    }

    const lines = log.mock.calls
      .map((call) => String(call[0]))
      .filter((line) => line.startsWith("{"))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({ event: "statement_notice_optout", result: "recorded" });
  });

  it("7: exports no GET handler", async () => {
    const route = await import("@/app/api/v1/vendor/statements/unsubscribe/route");

    expect("GET" in route).toBe(false);
  });

  it("8: does not read either statements switch and reads the binding from the Workers context", () => {
    const source = readFileSync(ROUTE_PATH, "utf-8");

    expect(source).not.toContain("VENDOR_STATEMENTS_ENABLED");
    expect(source).not.toContain("VENDOR_STATEMENT_NOTICES_ENABLED");
    expect(source).toContain('Symbol.for("__cloudflare-context__")');
  });
});
