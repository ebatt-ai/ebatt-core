/**
 * EBATT-666 Sprint 2: issuing a quote. Real SQLite through scripts/lib/local-d1-sqlite.ts, with
 * the fixture harness copied from quote-view.test.ts (it is not exported there) because the
 * guarded UPDATE and the read it guards are what this suite proves. Sprint 3's runtime probe does
 * not prove the in-UPDATE guard (A5); this suite does, including the race wrappers.
 *
 * Proves: the guard order, the A5 predicates inside ISSUE_SQL (race wrappers mutate the stored row
 * between the pre-read and the UPDATE), immutability after issue, and that a refused issue writes
 * nothing. Does NOT prove the HTTP route (issue-route.test.ts) or live Workers behaviour.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { MembershipRole } from "@/lib/orgs/types";

const mocks = vi.hoisted(() => ({
  schedule: vi.fn(),
  record: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/schedule-background", () => ({ scheduleBackground: mocks.schedule }));
vi.mock("@/lib/usage/record", () => ({ recordUsageEvent: mocks.record }));

import { issueQuote, type QuoteIssueUsage } from "@/lib/quotes/quote-issue";
import { confirmQuoteLine } from "@/lib/quotes/quote-view";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The one migration file with `suffix`. */
function migration(suffix: string): string {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
}

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const usersDdl = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const profilesDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE manufacturer_profiles (");
const junctionDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_request_manufacturers (");
const projectContextsDdl = extractDdl(
  "0027_project-contexts.sql",
  "CREATE TABLE IF NOT EXISTS project_contexts (",
);
const quoteRequestsDdl = extractDdl(
  "0072_quote-requests-source-type-codification.sql",
  "CREATE TABLE quote_requests_new (",
).replace("quote_requests_new", "quote_requests");
const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

const ISSUE_SUBSTRING = "SET status = 'issued'";

/**
 * A D1Database-shaped adapter; `run()` reports the engine's change count at `meta.changes`.
 * `beforeIssueSql` runs inside `prepare` for the issue UPDATE only — i.e. after the pre-read and
 * before `bind`/`run` — so a stale pre-read says "draft, firm" and only an in-UPDATE predicate can
 * refuse (A5). The mutation is test-only: the shipped ISSUE_SQL is never altered.
 */
function adapter(handle: SqliteDb, beforeIssueSql?: () => void): D1Database {
  const prepare = (query: string): Statement => {
    if (beforeIssueSql && query.includes(ISSUE_SUBSTRING)) beforeIssueSql();
    const statement = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        const info = statement.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
      execute: () => statement.all(...args),
    };
    return prepared;
  };

  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          statement.execute();
          return { results: [], success: true, meta: {} };
        });
        handle.exec("COMMIT");
        return results;
      } catch (err) {
        handle.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return db as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all();
/** The full stored state, in a stable order, for "a refused issue writes nothing". */
const snapshot = (): string =>
  JSON.stringify({
    quotes: rows("SELECT * FROM quotes ORDER BY id"),
    lines: rows("SELECT * FROM quote_lines ORDER BY quote_id, line_no"),
  });

/** Stub/real parent tables, the fixture users, then the three real migrations. */
function applySchema(): void {
  handle.exec(usersDdl);
  handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);");
  handle.exec(manufacturersDdl);
  handle.exec(profilesDdl);
  handle.exec("CREATE TABLE quote_responses (id TEXT PRIMARY KEY);");
  handle.exec(projectContextsDdl);
  handle.exec(quoteRequestsDdl);
  handle.exec(junctionDdl);

  handle.exec(`
    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');
    INSERT INTO users (id, email, email_verified, email_domain, domain_type, tenant_id, role) VALUES
      ('u_seller', 'seller@kereru.example', 1, 'kereru.example', 'business', 'kereru', 'user'),
      ('u_buyer', 'buyer@example.test', 1, 'example.test', 'business', 'ebatt', 'user'),
      ('u_viewer', 'viewer@example.test', 1, 'example.test', 'business', 'ebatt', 'user'),
      ('u_stranger', 'stranger@example.test', 1, 'example.test', 'business', 'kereru', 'user');
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  handle.exec(migration("rfq-invitations"));
  handle.exec(migration("generic-quotes-markets"));
}

function makeActor(
  orgId: string | null,
  role: MembershipRole | null,
  canSeeCost = false,
): ActorContext | undefined {
  if (orgId === null) return undefined;
  return {
    org: {
      id: orgId,
      slug: orgId,
      kind: orgId.startsWith("org_u_") ? "personal" : "business",
      name: orgId,
    },
    membershipRole: role,
    projectAccess: "all",
    canSeeCost,
    capabilities: [],
    isOperatorStaff: false,
  };
}

const seller = (canSeeCost = true): ActorContext | undefined =>
  makeActor("org_kereru", "member", canSeeCost);
const buyer = (role: MembershipRole = "member"): ActorContext | undefined =>
  makeActor(personalOrgId("u_buyer"), role);
const personalOrgId = (userId: string): string => `org_u_${userId}`;

interface QuoteSeed {
  id: string;
  sellerOrgId?: string;
  buyerOrgId?: string | null;
  status?: string;
  firmness?: string;
  validUntil?: string | null;
  taxResolved?: number;
}

function seedQuote(seed: QuoteSeed): void {
  const sellerOrgId = seed.sellerOrgId ?? "org_kereru";
  const buyerOrgId = seed.buyerOrgId === undefined ? personalOrgId("u_buyer") : seed.buyerOrgId;
  const validUntil = seed.validUntil === undefined ? "2099-12-31" : seed.validUntil;
  handle.exec(`
    INSERT INTO quotes
      (id, seller_org_id, buyer_org_id, version, status, firmness, valid_until, currency,
       market_id, tax_name, tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor,
       disclose_supplier)
    VALUES (${lit(seed.id)}, ${lit(sellerOrgId)},
            ${buyerOrgId === null ? "NULL" : lit(buyerOrgId)},
            1, ${lit(seed.status ?? "draft")}, ${lit(seed.firmness ?? "indicative")},
            ${validUntil === null ? "NULL" : lit(validUntil)},
            'AUD', 'AU', 'GST', 1000, ${seed.taxResolved ?? 1}, 250000, 25000, 275000, 0);
  `);
}

interface LineSeed {
  confirmation?: string;
  confirmedAt?: string | null;
  engineCheck?: string | null;
}

function seedLine(quoteId: string, lineNo: number, seed: LineSeed = {}): void {
  handle.exec(`
    INSERT INTO quote_lines
      (id, quote_id, line_no, kind, description, supplier_org_id, sourced_from_line_id,
       quantity, unit_price_minor, line_total_minor, cost_minor, tax_rate_bp, taxable,
       confirmation, confirmed_at, engine_check, snapshot_json)
    VALUES (${lit(`ql_${quoteId}_${lineNo}`)}, ${lit(quoteId)}, ${lineNo},
            'product', ${lit(`Line ${lineNo}`)}, 'org_kereru', NULL,
            2, 100000, 200000, 80000, 1000, 1,
            ${lit(seed.confirmation ?? "confirmed")},
            ${seed.confirmedAt === undefined || seed.confirmedAt === null ? "NULL" : lit(seed.confirmedAt)},
            ${seed.engineCheck === undefined || seed.engineCheck === null ? "NULL" : lit(seed.engineCheck)},
            '{"kind":"product"}');
  `);
}

/** A draft with every line confirmed, tax resolved and a far-future validity date. */
function seedFirmDraft(id: string): void {
  seedQuote({ id });
  seedLine(id, 1);
  seedLine(id, 2);
}

function quoteRow(quoteId: string): Row {
  return rows(`SELECT * FROM quotes WHERE id = ${lit(quoteId)}`)[0];
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  applySchema();
  db = adapter(handle);
  mocks.schedule.mockClear();
  mocks.record.mockClear();
});

afterEach(() => {
  handle.close();
});

describe("EBATT-666 Sprint 2 — issueQuote guards", () => {
  it("should classify every guard before writing", async () => {
    seedFirmDraft("q_firm");
    seedQuote({ id: "q_issued", status: "issued" });
    seedLine("q_issued", 1);
    seedQuote({ id: "q_unconfirmed" });
    seedLine("q_unconfirmed", 1);
    seedLine("q_unconfirmed", 2, { confirmation: "indicative" });
    seedQuote({ id: "q_expired", validUntil: "2000-01-01" });
    seedLine("q_expired", 1);
    seedQuote({ id: "q_engine", });
    seedLine("q_engine", 1, { engineCheck: "fail" });
    seedQuote({ id: "q_tax", taxResolved: 0 });
    seedLine("q_tax", 1);

    const before = snapshot();

    expect(await issueQuote(db, "q_firm", makeActor("org_kereru", "viewer"))).toEqual({
      ok: false,
      error: "read_only",
    });
    expect(await issueQuote(db, "q_firm", undefined)).toEqual({
      ok: false,
      error: "not_seller",
    });
    expect(
      await issueQuote(db, "q_firm", makeActor(personalOrgId("u_stranger"), "owner")),
    ).toEqual({ ok: false, error: "quote_not_found" });
    expect(await issueQuote(db, "q_missing", seller())).toEqual({
      ok: false,
      error: "quote_not_found",
    });
    // A7: the buyer of an issued quote may not issue.
    expect(await issueQuote(db, "q_issued", buyer())).toEqual({
      ok: false,
      error: "not_seller",
    });
    expect(await issueQuote(db, "q_issued", seller())).toEqual({
      ok: false,
      error: "not_draft",
    });
    expect(await issueQuote(db, "q_unconfirmed", seller())).toEqual({
      ok: false,
      error: "not_firm",
    });
    expect(await issueQuote(db, "q_expired", seller())).toEqual({
      ok: false,
      error: "not_firm",
    });
    expect(await issueQuote(db, "q_engine", seller())).toEqual({
      ok: false,
      error: "not_firm",
    });
    expect(await issueQuote(db, "q_tax", seller())).toEqual({
      ok: false,
      error: "not_firm",
    });

    // "None writes": the full stored state, `updated_at` included, is unchanged.
    expect(snapshot()).toBe(before);
  });
});

describe("EBATT-666 Sprint 2 — issueQuote transition", () => {
  it("should issue a firm draft once and then refuse a second issue", async () => {
    seedFirmDraft("q_ok");

    const result = await issueQuote(db, "q_ok", seller());
    if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
    expect(result.view.status).toBe("issued");
    expect(result.view.issuedAt).not.toBeNull();
    expect(result.view.firmness).toBe("firm");
    expect(quoteRow("q_ok").status).toBe("issued");
    expect(quoteRow("q_ok").firmness).toBe("firm");
    expect(quoteRow("q_ok").issued_at).not.toBeNull();

    expect(await issueQuote(db, "q_ok", seller())).toEqual({ ok: false, error: "not_draft" });
  });

  it("should keep an issued quote immutable through confirmQuoteLine", async () => {
    seedFirmDraft("q_locked");
    const issued = await issueQuote(db, "q_locked", seller());
    expect(issued.ok).toBe(true);

    expect(await confirmQuoteLine(db, "q_locked", 1, seller())).toEqual({
      ok: false,
      error: "not_draft",
    });
  });

  it("should let exactly one of two concurrent issues win", async () => {
    seedFirmDraft("q_race");

    const [first, second] = await Promise.all([
      issueQuote(db, "q_race", seller()),
      issueQuote(db, "q_race", seller()),
    ]);
    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
    const loser = first.ok ? second : first;
    expect(loser).toEqual({ ok: false, error: "not_draft" });

    const issuedAt = quoteRow("q_race").issued_at;
    expect(issuedAt).not.toBeNull();
    const again = await issueQuote(db, "q_race", seller());
    expect(again).toEqual({ ok: false, error: "not_draft" });
    expect(quoteRow("q_race").issued_at).toBe(issuedAt);
  });
});

describe("EBATT-666 Sprint 2 — A5: the guard lives inside the UPDATE", () => {
  it("should refuse when the quote stops being a draft between the read and the UPDATE", async () => {
    seedFirmDraft("q_stale_status");
    const racy = adapter(handle, () => {
      handle.exec("UPDATE quotes SET status = 'issued' WHERE id = 'q_stale_status'");
    });

    expect(await issueQuote(racy, "q_stale_status", seller())).toEqual({
      ok: false,
      error: "not_draft",
    });
    // The UPDATE matched nothing: the test's own mutation left issued_at untouched.
    expect(quoteRow("q_stale_status").issued_at).toBeNull();
  });

  it("should refuse when a line stops being confirmed between the read and the UPDATE", async () => {
    seedFirmDraft("q_stale_line");
    const racy = adapter(handle, () => {
      handle.exec("UPDATE quote_lines SET confirmation = 'indicative' WHERE quote_id = 'q_stale_line' AND line_no = 1");
    });

    expect(await issueQuote(racy, "q_stale_line", seller())).toEqual({
      ok: false,
      error: "not_firm",
    });
    expect(quoteRow("q_stale_line").status).toBe("draft");
    expect(quoteRow("q_stale_line").issued_at).toBeNull();
  });
});

const usage: QuoteIssueUsage = {
  tenantId: "ebatt883-tenant",
  userId: "u_seller",
  email: "seller@kereru.example",
  isOperatorOrgMember: false,
  synthetic: false,
};

/** A1: the recorder is scheduled, not awaited, so settle every captured promise first. */
async function settleScheduled(): Promise<void> {
  for (const call of mocks.schedule.mock.calls) await call[0];
}

describe("EBATT-883 Sprint 4 — quote.issued usage event", () => {
  it("should schedule exactly one quote.issued event on a successful issue", async () => {
    seedFirmDraft("q_usage_ok");

    const result = await issueQuote(db, "q_usage_ok", seller(), undefined, usage);
    expect(result.ok).toBe(true);
    await settleScheduled();

    expect(mocks.schedule).toHaveBeenCalledTimes(1);
    expect(mocks.schedule.mock.calls[0][1]).toBe("usage_event_schedule_failed");
    expect(mocks.record).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(db, {
      kind: "quote.issued",
      tenantId: "ebatt883-tenant",
      userId: "u_seller",
      email: "seller@kereru.example",
      orgId: "org_kereru",
      isOperatorOrgMember: false,
      synthetic: false,
    });
  });

  it("should record nothing when the issue is refused", async () => {
    seedQuote({ id: "q_usage_refused" });
    seedLine("q_usage_refused", 1);
    seedLine("q_usage_refused", 2, { confirmation: "indicative" });

    const result = await issueQuote(db, "q_usage_refused", seller(), undefined, usage);
    expect(result).toEqual({ ok: false, error: "not_firm" });
    await settleScheduled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("should record nothing without a usage context", async () => {
    seedFirmDraft("q_no_usage");

    const result = await issueQuote(db, "q_no_usage", seller());
    expect(result.ok).toBe(true);
    await settleScheduled();
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("should carry the synthetic flag into the recorder input", async () => {
    seedFirmDraft("q_usage_synthetic");

    const result = await issueQuote(db, "q_usage_synthetic", seller(), undefined, {
      ...usage,
      synthetic: true,
    });
    expect(result.ok).toBe(true);
    await settleScheduled();

    expect(mocks.record).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ kind: "quote.issued", synthetic: true }),
    );
  });
});
