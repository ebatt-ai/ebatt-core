/**
 * EBATT-659 (MT-P1A-S2) Sprint 4: the invitation inbox read over real SQLite.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock of the
 * code under test: migration 0087 is applied over stubs for the FK targets and 0072's real
 * `quote_requests` DDL, then `listInvitationsForOrg` runs against it.
 *
 * Proves: only the given org's invitations are returned, joined to the RFQ and newest first; the
 * 50-row cap; and A7's vocabulary rejection (an unknown stored value is logged and its row
 * skipped, never mapped to the least-privileged value).
 * Does NOT prove: the route envelope (route.test.ts) or the §8.A inbox legs (probe RA-659f/g/h/j).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  INVITATION_LIST_LIMIT,
  listInvitationsForOrg,
} from "@/lib/quotes/invitation-queries";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

/** Migration 0072's real `quote_requests` DDL, renamed from the scratch table. */
const m72 = readFileSync(join(dir, "0072_quote-requests-source-type-codification.sql"), "utf-8");
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72
  .slice(ddlStart, ddlEnd)
  .replace("quote_requests_new", "quote_requests");

const KERERU = "org_kereru";
const OTHER = "org_other";
const NONE = "org_none";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const sqlLit = (v: string | null): string => (v === null ? "NULL" : lit(v));

interface Statement {
  bind(...values: unknown[]): Statement;
  all<T = Row>(): Promise<{ results: T[]; success: boolean; meta: Record<string, unknown> }>;
}

/** The smallest D1Database shape `listInvitationsForOrg` uses. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = values;
        return prepared;
      },
      all: async <T = Row>() =>
        ({ results: statement.all(...args) as T[], success: true, meta: {} }) as unknown as Result & {
          results: T[];
        },
    };
    return prepared;
  };
  return { prepare } as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

/** Stub FK targets plus the real 0072 quote_requests table, then migration 0087. */
function createSchema(): void {
  handle.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY);
    CREATE TABLE organisations (id TEXT PRIMARY KEY, kind TEXT, personal_user_id TEXT);
    CREATE TABLE memberships (user_id TEXT NOT NULL, org_id TEXT NOT NULL);
    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
    INSERT INTO organisations (id, kind, personal_user_id) VALUES
      ('${KERERU}', 'business', NULL),
      ('${OTHER}', 'business', NULL);
  `);
  handle.exec(quoteRequestsDdl);
  // EBATT-866 P01's nullable buyer snapshot (buyer_name / buyer_company).
  handle.exec(migration("quote-buyer-identity"));
  handle.exec(migration("rfq-invitations"));
}

interface RfqFixture {
  id: string;
  title: string;
  status?: string;
  country?: string | null;
  region?: string | null;
  createdAt?: number;
  buyerName?: string | null;
  buyerCompany?: string | null;
}

function seedRfq(rfq: RfqFixture): void {
  handle.exec(`INSERT INTO quote_requests
    (id, user_id, title, source_type, quantity, status, delivery_country, delivery_region,
     created_at, updated_at, buyer_name, buyer_company)
    VALUES (${lit(rfq.id)}, 'u_seed', ${lit(rfq.title)}, 'manual', 1,
            ${lit(rfq.status ?? "submitted")}, ${sqlLit(rfq.country ?? null)},
            ${sqlLit(rfq.region ?? null)}, ${rfq.createdAt ?? 1}, ${rfq.createdAt ?? 1},
            ${sqlLit(rfq.buyerName ?? null)}, ${sqlLit(rfq.buyerCompany ?? null)});`);
}

interface InvitationFixture {
  id: string;
  rfqId: string;
  org: string;
  role?: string;
  reason?: string;
  status?: string;
  createdAt?: number;
}

function seedInvitation(inv: InvitationFixture): void {
  handle.exec(`INSERT INTO rfq_invitations
    (id, rfq_id, invitee_org_id, role, reason, status, sla_deadline, created_at)
    VALUES (${lit(inv.id)}, ${lit(inv.rfqId)}, ${lit(inv.org)},
            ${lit(inv.role ?? "prime")}, ${lit(inv.reason ?? "site_owner")},
            ${lit(inv.status ?? "pending")}, NULL, ${inv.createdAt ?? 1});`);
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  createSchema();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
  vi.restoreAllMocks();
});

describe("EBATT-659 Sprint 4 — listInvitationsForOrg", () => {
  it("1: returns only the given org's rows, joined to the RFQ, newest first", async () => {
    seedRfq({ id: "qr_1", title: "RFQ one", status: "submitted", country: "NZ", region: "asia_pacific", createdAt: 101 });
    seedRfq({ id: "qr_2", title: "RFQ two", status: "sent", country: "AU", region: "europe", createdAt: 102 });
    seedRfq({ id: "qr_3", title: "RFQ three", status: "draft", createdAt: 103 });
    seedRfq({ id: "qr_other", title: "Other org RFQ", createdAt: 104 });

    seedInvitation({ id: "inv_1", rfqId: "qr_1", org: KERERU, createdAt: 10 });
    seedInvitation({ id: "inv_2", rfqId: "qr_2", org: KERERU, createdAt: 20 });
    seedInvitation({ id: "inv_3", rfqId: "qr_3", org: KERERU, createdAt: 30 });
    seedInvitation({ id: "inv_other", rfqId: "qr_other", org: OTHER, createdAt: 40 });

    const items = await listInvitationsForOrg(db, KERERU);

    expect(items).toHaveLength(3);
    expect(items.map((i) => i.id)).toEqual(["inv_3", "inv_2", "inv_1"]);
    expect(items.map((i) => i.createdAt)).toEqual([30, 20, 10]);
    expect(items.every((i) => i.inviteeOrgId === KERERU)).toBe(true);

    expect(items[0].rfq).toEqual({
      id: "qr_3",
      title: "RFQ three",
      status: "draft",
      deliveryCountry: null,
      deliveryRegion: null,
      createdAt: 103,
      buyerName: null,
      buyerCompany: null,
    });
    expect(items[1].rfq).toEqual({
      id: "qr_2",
      title: "RFQ two",
      status: "sent",
      deliveryCountry: "AU",
      deliveryRegion: "europe",
      createdAt: 102,
      buyerName: null,
      buyerCompany: null,
    });
    expect(items[2].rfq.title).toBe("RFQ one");
    expect(items[2].rfq.deliveryCountry).toBe("NZ");
  });

  it("2: caps at INVITATION_LIST_LIMIT, newest first, and isolates other orgs", async () => {
    const total = INVITATION_LIST_LIMIT + 1;
    for (let i = 1; i <= total; i++) {
      const n = String(i).padStart(2, "0");
      seedRfq({ id: `qr_${n}`, title: `RFQ ${n}`, createdAt: i });
      seedInvitation({ id: `inv_${n}`, rfqId: `qr_${n}`, org: KERERU, createdAt: i });
    }
    seedRfq({ id: "qr_other", title: "Other org RFQ", createdAt: 1000 });
    seedInvitation({ id: "inv_other", rfqId: "qr_other", org: OTHER, createdAt: 1000 });

    const own = await listInvitationsForOrg(db, KERERU);
    expect(own).toHaveLength(INVITATION_LIST_LIMIT);
    expect(own[0].createdAt).toBe(total);
    expect(own[INVITATION_LIST_LIMIT - 1].createdAt).toBe(2);
    expect(own.every((i) => i.inviteeOrgId === KERERU)).toBe(true);

    const other = await listInvitationsForOrg(db, OTHER);
    expect(other).toHaveLength(1);
    expect(other[0].id).toBe("inv_other");

    expect(await listInvitationsForOrg(db, NONE)).toEqual([]);
  });

  it("3: carries the stored buyer snapshot and leaves a legacy row null", async () => {
    seedRfq({
      id: "qr_identity",
      title: "Buyer identity RFQ",
      createdAt: 200,
      buyerName: "Ada Lovelace",
      buyerCompany: "Analytical Engines Ltd",
    });
    seedRfq({ id: "qr_legacy", title: "Pre-0116 RFQ", createdAt: 100 });
    seedInvitation({ id: "inv_identity", rfqId: "qr_identity", org: KERERU, createdAt: 20 });
    seedInvitation({ id: "inv_legacy", rfqId: "qr_legacy", org: KERERU, createdAt: 10 });

    const items = await listInvitationsForOrg(db, KERERU);
    const identity = items.find((i) => i.rfqId === "qr_identity");
    const legacy = items.find((i) => i.rfqId === "qr_legacy");

    expect(identity?.rfq.buyerName).toBe("Ada Lovelace");
    expect(identity?.rfq.buyerCompany).toBe("Analytical Engines Ltd");
    expect(legacy?.rfq.buyerName).toBeNull();
    expect(legacy?.rfq.buyerCompany).toBeNull();
  });

  it("4: A7 rejects an unknown stored vocabulary value instead of mapping it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    seedRfq({ id: "qr_bad_status", title: "Bad status RFQ", createdAt: 1 });
    seedRfq({ id: "qr_bad_role", title: "Bad role RFQ", createdAt: 2 });
    seedRfq({ id: "qr_valid", title: "Valid RFQ", createdAt: 3 });

    // 'responded' is a junction-table value, not an invitation status.
    seedInvitation({ id: "inv_bad_status", rfqId: "qr_bad_status", org: KERERU, status: "responded", createdAt: 30 });
    seedInvitation({ id: "inv_bad_role", rfqId: "qr_bad_role", org: KERERU, role: "admin", createdAt: 20 });
    seedInvitation({ id: "inv_valid", rfqId: "qr_valid", org: KERERU, status: "pending", createdAt: 10 });

    const items = await listInvitationsForOrg(db, KERERU);

    expect(items.map((i) => i.id)).toEqual(["inv_valid"]);
    for (const item of items) {
      expect(["pending", "sent", "viewed", "accepted", "declined", "expired"]).toContain(item.status);
      expect(["prime", "supplier"]).toContain(item.role);
    }

    const logged = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain('"event":"rfq_invitation_vocabulary"');
    expect(logged).toContain('"field":"status"');
    expect(logged).toContain('"value":"responded"');
    expect(logged).toContain('"field":"role"');
    expect(logged).toContain('"value":"admin"');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
