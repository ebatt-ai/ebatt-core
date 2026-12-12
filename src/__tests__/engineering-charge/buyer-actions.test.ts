/**
 * EBATT-903 Sprint 1: the buyer's accept/decline/withdraw library (spec §5 sprint 1 tests 1–10).
 *
 * `acceptCharge`, `declineCharge` and `withdrawCharge` run for real against an in-memory database
 * built from migration 0126 over stub parents. The D1 adapter executes every `batch()` statement
 * through node:sqlite's `run()` so the zero-change split (`settle`/`settleAccept`) and the rollback
 * can be asserted. Only `getQuoteRequestById` is mocked (its own SQL is covered by the quotes
 * tests); `readChargeById` and `readPublicBuyerIdentity` stay real, so test 7's vendor-side caller
 * exercises the buyer-identity read. Does NOT prove a route, the HTTP envelope, any UI or D1 on the
 * edge (sprints 2–6 and the §8.A probe).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { extractStringLiterals } from "../../../scripts/lib/sql-string-literals";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { QUOTE_WRITE_ROLES } from "@/lib/quotes/quote-types";
import { CHARGE_TRANSITIONS } from "@/lib/engineering-charge/transitions";
import { TERMINAL_CHARGE_STATUSES } from "@/lib/engineering-charge/types";
import {
  acceptCharge, declineCharge, withdrawCharge,
  type BuyerCaller,
} from "@/lib/engineering-charge/buyer-actions";

const mocks = vi.hoisted(() => ({ getQuoteRequestById: vi.fn(), scheduleChargeNotice: vi.fn() }));

vi.mock("@/lib/quotes/queries", () => ({ getQuoteRequestById: mocks.getQuoteRequestById }));
vi.mock("@/lib/engineering-charge/notify", () => ({ scheduleChargeNotice: mocks.scheduleChargeNotice }));

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: { changes?: number } };

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): number;
}

/** A D1Database-shaped adapter; `run()` and every batch statement report engine change counts. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const stmt = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const statement: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        const info = stmt.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
      execute: () => Number(stmt.run(...args).changes),
    };
    return statement;
  };
  const db = {
    prepare,
    // D1 runs a batch atomically; stop at the first throw and roll it back (T1, T10).
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => ({
          results: [],
          success: true,
          meta: { changes: statement.execute() },
        }));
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

const chargeSql = readFileSync(
  join(process.cwd(), "migrations/0126_engineering-charges.sql"), "utf-8",
);
const STUB_PARENTS = [
  "CREATE TABLE quote_requests (id TEXT PRIMARY KEY, buyer_name TEXT, buyer_company TEXT)",
  "CREATE TABLE tenants (id TEXT PRIMARY KEY, display_name TEXT)",
  "CREATE TABLE organisations (id TEXT PRIMARY KEY)",
  "CREATE TABLE users (id TEXT PRIMARY KEY)",
  "CREATE TABLE quotes (id TEXT PRIMARY KEY)",
];

const NOW = new Date("2026-12-05T06:00:00.000Z");
const LATER = new Date(NOW.getTime() + 60_000);
/** Seeded rows were last written a day before the call: the event guard compares `updated_at`. */
const SEED_AT = new Date(NOW.getTime() - 86_400_000).toISOString();

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const sqlVal = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : lit(value);

function actor(role: string | null, orgId = "org_b"): ActorContext {
  return {
    org: { id: orgId }, membershipRole: role, projectAccess: "all",
  } as unknown as ActorContext;
}

function caller(
  role: string | null,
  orgId = "org_b",
  userId = "user_owner",
  email = "owner@example.com",
): BuyerCaller {
  return { actor: actor(role, orgId), userId, email };
}

interface ChargeSeed {
  id?: string;
  rfqId?: string;
  vendorOrgId?: string;
  buyerOrgId?: string;
  status?: string;
  amountMinor?: number | null;
  currency?: string | null;
}

function seedCharge(seed: ChargeSeed = {}): string {
  const id = seed.id ?? "ec_1";
  const at = SEED_AT;
  db.exec(`INSERT INTO engineering_charges
    (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
     amount_minor, currency, created_at, updated_at)
    VALUES (${lit(id)}, ${lit(seed.rfqId ?? "rfq_1")}, 'site_1', ${lit(seed.vendorOrgId ?? "org_v")},
      ${lit(seed.buyerOrgId ?? "org_b")}, 'user_b', ${lit(seed.status ?? "offered")},
      ${sqlVal(seed.amountMinor ?? null)}, ${sqlVal(seed.currency ?? null)},
      ${lit(at)}, ${lit(at)})`);
  return id;
}

let db: SqliteDb;
let d1: D1Database;

const rows = (query: string): Row[] => db.prepare(query).all();
const charge = (id = "ec_1"): Row =>
  rows(`SELECT * FROM engineering_charges WHERE id = ${lit(id)}`)[0];
const events = (chargeId?: string): Row[] => rows(
  chargeId === undefined
    ? "SELECT * FROM engineering_charge_events ORDER BY rowid"
    : `SELECT * FROM engineering_charge_events WHERE charge_id = ${lit(chargeId)} ORDER BY rowid`,
);

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of STUB_PARENTS) db.exec(statement);
  db.exec(chargeSql);
  db.exec(`
    INSERT INTO quote_requests (id, buyer_name, buyer_company) VALUES
      ('rfq_1', 'Jo Buyer', 'Acme Ltd'), ('rfq_2', 'Jo Buyer', 'Acme Ltd'),
      ('rfq_3', 'Jo Buyer', 'Acme Ltd'), ('rfq_4', 'Jo Buyer', 'Acme Ltd');
    INSERT INTO tenants (id, display_name) VALUES ('site_1', 'Volt Site');
    INSERT INTO organisations (id) VALUES ('org_v'), ('org_b'), ('org_other');
    INSERT INTO users (id) VALUES
      ('user_owner'), ('user_admin'), ('user_member'), ('user_viewer'), ('user_b');
  `);
  d1 = adapter(db);
  mocks.getQuoteRequestById.mockReset();
  mocks.getQuoteRequestById.mockResolvedValue({ id: "rfq_1" });
  mocks.scheduleChargeNotice.mockReset();
});

afterEach(() => {
  db.close();
});

describe("EBATT-903 Sprint 1 — buyer accept/decline/withdraw library", () => {
  it("1: accept from offered stores the accepted fields and one buyer accept event", async () => {
    const id = seedCharge({ status: "offered", amountMinor: 123456, currency: "AUD" });
    const result = await acceptCharge(
      d1, caller("owner", "org_b", "user_owner", "owner@example.com"),
      { chargeId: id, amountMinor: 123456, currency: "AUD", wordingVersion: "w_v1" }, NOW,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected accept to succeed");
    expect(result.read.viewer).toBe("buyer");

    const row = charge(id);
    expect(row.status).toBe("accepted");
    expect(row.accepted_amount_minor).toBe(123456);
    expect(row.accepted_currency).toBe("AUD");
    expect(row.accepted_wording_version).toBe("w_v1");
    expect(row.contact_consent_version).toBe("w_v1");
    expect(row.accepted_at).toBe(NOW.toISOString());
    expect(row.buyer_contact_email).toBe("owner@example.com");
    expect(row.updated_at).toBe(NOW.toISOString());

    const event = events(id);
    expect(event).toHaveLength(1);
    expect(event[0]).toMatchObject({
      charge_id: id,
      event: "accept",
      actor_side: "buyer",
      actor_user_id: "user_owner",
      amount_minor: 123456,
      currency: "AUD",
      notice_status: null,
    });
    expect(event[0].at).toBe(NOW.toISOString());
  });

  it("2: a stale amount and a stale currency are charge_changed with the current read", async () => {
    const id = seedCharge({ status: "offered", amountMinor: 123456, currency: "AUD" });
    const staleAmount = await acceptCharge(
      d1, caller("owner"),
      { chargeId: id, amountMinor: 1000, currency: "AUD", wordingVersion: "w_v1" }, NOW,
    );
    expect(staleAmount.ok).toBe(false);
    if (staleAmount.ok) throw new Error("expected a refusal");
    expect(staleAmount.reason).toBe("charge_changed");
    expect(staleAmount.read?.viewer).toBe("buyer");
    expect(staleAmount.read?.charge?.amountMinor).toBe(123456);

    const staleCurrency = await acceptCharge(
      d1, caller("owner"),
      { chargeId: id, amountMinor: 123456, currency: "EUR", wordingVersion: "w_v1" }, LATER,
    );
    expect(staleCurrency.ok).toBe(false);
    if (staleCurrency.ok) throw new Error("expected a refusal");
    expect(staleCurrency.reason).toBe("charge_changed");
    expect(staleCurrency.read?.charge?.currency).toBe("AUD");

    expect(charge(id).status).toBe("offered");
    expect(events(id)).toHaveLength(0);
  });

  it.each(["requested", "accepted", "declined", "withdrawn", "vendor_closed"])(
    "3: accept from %s is illegal_state and writes nothing",
    async (status) => {
      const id = seedCharge({ status, amountMinor: 500, currency: "AUD" });
      const result = await acceptCharge(
        d1, caller("owner"),
        { chargeId: id, amountMinor: 500, currency: "AUD", wordingVersion: "w_v1" }, NOW,
      );
      expect(result).toEqual({ ok: false, reason: "illegal_state" });
      expect(charge(id).status).toBe(status);
      expect(events(id)).toHaveLength(0);
    },
  );

  it("4: decline from offered writes declined and one event; later writes are illegal_state", async () => {
    const id = seedCharge({ status: "offered", amountMinor: 500, currency: "AUD" });
    const first = await declineCharge(d1, caller("owner"), id, NOW);
    expect(first.ok).toBe(true);

    expect(charge(id).status).toBe("declined");
    const event = events(id);
    expect(event).toHaveLength(1);
    expect(event[0]).toMatchObject({
      event: "decline", actor_side: "buyer", actor_user_id: "user_owner",
      amount_minor: null, currency: null,
    });

    const second = await declineCharge(d1, caller("admin", "org_b", "user_admin"), id, LATER);
    expect(second).toEqual({ ok: false, reason: "illegal_state" });
    const later = await acceptCharge(
      d1, caller("owner"),
      { chargeId: id, amountMinor: 500, currency: "AUD", wordingVersion: "w_v1" }, LATER,
    );
    expect(later).toEqual({ ok: false, reason: "illegal_state" });
    expect(charge(id).status).toBe("declined");
    expect(events(id)).toHaveLength(1);
  });

  it("5: withdraw from requested and waived writes withdrawn; offered and terminals refuse", async () => {
    const requested = seedCharge({ id: "ec_req", rfqId: "rfq_1", status: "requested" });
    const waived = seedCharge({ id: "ec_waived", rfqId: "rfq_2", status: "waived" });

    const first = await withdrawCharge(d1, caller("owner"), requested, NOW);
    expect(first.ok).toBe(true);
    const second = await withdrawCharge(d1, caller("member", "org_b", "user_member"), waived, LATER);
    expect(second.ok).toBe(true);

    expect(charge(requested).status).toBe("withdrawn");
    expect(charge(waived).status).toBe("withdrawn");
    const all = events();
    expect(all).toHaveLength(2);
    for (const event of all) {
      expect(event).toMatchObject({
        event: "withdraw", actor_side: "buyer", amount_minor: null, currency: null,
      });
    }
  });

  it.each(["offered", ...TERMINAL_CHARGE_STATUSES])(
    "5: withdraw from %s is illegal_state and writes nothing",
    async (status) => {
      const id = seedCharge({ status, amountMinor: 500, currency: "AUD" });
      const result = await withdrawCharge(d1, caller("owner"), id, NOW);
      expect(result).toEqual({ ok: false, reason: "illegal_state" });
      expect(charge(id).status).toBe(status);
      expect(events(id)).toHaveLength(0);
    },
  );

  it("6: a viewer is forbidden; owner, admin and member each accept fresh rows", async () => {
    const viewerRow = seedCharge({ id: "ec_viewer", rfqId: "rfq_1", amountMinor: 1000, currency: "AUD" });
    const input = (chargeId: string) =>
      ({ chargeId, amountMinor: 1000, currency: "AUD", wordingVersion: "w_v1" });

    const forbidden = await acceptCharge(
      d1, caller("viewer", "org_b", "user_viewer"), input(viewerRow), NOW,
    );
    expect(forbidden).toEqual({ ok: false, reason: "forbidden" });
    expect(charge(viewerRow).status).toBe("offered");
    expect(events(viewerRow)).toHaveLength(0);
    expect(QUOTE_WRITE_ROLES).toEqual(["owner", "admin", "member"]);

    const writerRows = [
      { id: seedCharge({ id: "ec_owner", rfqId: "rfq_2", amountMinor: 1000, currency: "AUD" }),
        role: "owner", user: "user_owner" },
      { id: seedCharge({ id: "ec_admin", rfqId: "rfq_3", amountMinor: 1000, currency: "AUD" }),
        role: "admin", user: "user_admin" },
      { id: seedCharge({ id: "ec_member", rfqId: "rfq_4", amountMinor: 1000, currency: "AUD" }),
        role: "member", user: "user_member" },
    ];
    for (const { id, role, user } of writerRows) {
      const result = await acceptCharge(d1, caller(role, "org_b", user), input(id), NOW);
      expect(result.ok).toBe(true);
      expect(charge(id).status).toBe("accepted");
      expect(events(id)).toHaveLength(1);
    }
  });

  it("7: a vendor caller, a foreign org, an unknown id and an invisible RFQ are not_found", async () => {
    const id = seedCharge({ status: "offered", amountMinor: 1000, currency: "AUD" });
    const input = { chargeId: id, amountMinor: 1000, currency: "AUD", wordingVersion: "w_v1" };

    expect(await acceptCharge(d1, caller("owner", "org_v", "user_b"), input, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await acceptCharge(d1, caller("owner", "org_other", "user_b"), input, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await acceptCharge(d1, caller("owner", "org_b", "user_owner"),
      { ...input, chargeId: "ec_unknown" }, NOW)).toEqual({ ok: false, reason: "not_found" });

    mocks.getQuoteRequestById.mockResolvedValueOnce(null);
    expect(await acceptCharge(d1, caller("owner", "org_b", "user_owner"), input, LATER)).toEqual({
      ok: false, reason: "not_found",
    });

    expect(charge(id).status).toBe("offered");
    expect(events(id)).toHaveLength(0);
  });

  it("8: a charge whose buyer_org_id is foreign is not_found to an owner of another org", async () => {
    const id = seedCharge({ status: "offered", buyerOrgId: "org_other", amountMinor: 1000, currency: "AUD" });
    const result = await declineCharge(d1, caller("owner", "org_b", "user_owner"), id, NOW);
    expect(result).toEqual({ ok: false, reason: "not_found" });
    expect(charge(id).status).toBe("offered");
    expect(events(id)).toHaveLength(0);
  });

  it("9: the status-set literals equal the transition table", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/buyer-actions.ts"), "utf-8",
    );
    const { literals, unterminatedTemplateLine } = extractStringLiterals(source);
    expect(unterminatedTemplateLine).toBeNull();

    const statusSets = literals
      .map(({ text }) => text)
      .filter((text) => /^\('(?:[a-z_]+)'(?:,\s*'[a-z_]+')*\)$/.test(text))
      .map((text) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    expect(statusSets).toHaveLength(2);

    const one = statusSets.find((statuses) => statuses.length === 1);
    const two = statusSets.find((statuses) => statuses.length === 2);
    expect(one).toEqual([...CHARGE_TRANSITIONS.accept.from]);
    expect(one).toEqual([...CHARGE_TRANSITIONS.decline.from]);
    expect(two).toEqual([...CHARGE_TRANSITIONS.withdraw.from]);
  });

  it("10: a ghost user rolls the batch back; every literal is scoped and no literal names quote_requests", async () => {
    const id = seedCharge({ status: "offered", amountMinor: 1000, currency: "AUD" });
    await expect(acceptCharge(
      d1, caller("owner", "org_b", "ghost_user", "ghost@example.com"),
      { chargeId: id, amountMinor: 1000, currency: "AUD", wordingVersion: "w_v1" }, NOW,
    )).rejects.toThrow();
    expect(charge(id).status).toBe("offered");
    expect(events(id)).toHaveLength(0);

    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/buyer-actions.ts"), "utf-8",
    );
    const { literals } = extractStringLiterals(source);
    const chargeLiterals = literals.filter(({ text }) =>
      /\b(?:FROM|UPDATE)\s+engineering_charges\b/.test(text),
    );
    expect(chargeLiterals).toHaveLength(6);
    const updates = chargeLiterals.filter(({ text }) =>
      /^\s*UPDATE engineering_charges/.test(text),
    );
    const eventInserts = chargeLiterals.filter(({ text }) =>
      /^\s*INSERT INTO engineering_charge_events/.test(text),
    );
    expect(updates).toHaveLength(3);
    expect(eventInserts).toHaveLength(3);
    for (const { text, line } of updates) {
      expect(text, `line ${line} names no buyer predicate`).toContain("buyer_org_id");
    }
    for (const { text, line } of eventInserts) {
      expect(text, `line ${line} is not EXISTS-guarded`).toContain("EXISTS");
    }
    for (const { text, line } of literals) {
      expect(text, `line ${line} names quote_requests`).not.toContain("quote_requests");
    }
  });

  it("14: accept, decline and withdraw schedule one notice each; refusals schedule none", async () => {
    const acceptId = seedCharge({
      id: "ec_accept", rfqId: "rfq_1", status: "offered", amountMinor: 123456, currency: "AUD",
    });
    const declineId = seedCharge({ id: "ec_decline", rfqId: "rfq_2", status: "offered", amountMinor: 500, currency: "AUD" });
    const withdrawId = seedCharge({ id: "ec_withdraw", rfqId: "rfq_3", status: "requested" });

    expect((await acceptCharge(d1, caller("owner"), {
      chargeId: acceptId, amountMinor: 123456, currency: "AUD", wordingVersion: "w_v1",
    }, NOW)).ok).toBe(true);
    const acceptEvent = events(acceptId).find((event) => event.event === "accept");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(acceptId, acceptEvent?.id, "accept");

    expect((await declineCharge(d1, caller("owner"), declineId, NOW)).ok).toBe(true);
    const declineEvent = events(declineId).find((event) => event.event === "decline");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(declineId, declineEvent?.id, "decline");

    expect((await withdrawCharge(d1, caller("owner"), withdrawId, NOW)).ok).toBe(true);
    const withdrawEvent = events(withdrawId).find((event) => event.event === "withdraw");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(withdrawId, withdrawEvent?.id, "withdraw");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(3);

    // A stale amount is charge_changed; accept from a terminal state is illegal_state.
    const staleId = seedCharge({
      id: "ec_stale", rfqId: "rfq_4", status: "offered", amountMinor: 123456, currency: "AUD",
    });
    mocks.scheduleChargeNotice.mockClear();
    expect(await acceptCharge(d1, caller("owner"), {
      chargeId: staleId, amountMinor: 1000, currency: "AUD", wordingVersion: "w_v1",
    }, NOW)).toMatchObject({ ok: false, reason: "charge_changed" });
    expect(mocks.scheduleChargeNotice).not.toHaveBeenCalled();

    db.exec(`UPDATE engineering_charges SET status = 'declined' WHERE id = ${lit(staleId)}`);
    expect(await acceptCharge(d1, caller("owner"), {
      chargeId: staleId, amountMinor: 123456, currency: "AUD", wordingVersion: "w_v1",
    }, LATER)).toEqual({ ok: false, reason: "illegal_state" });
    expect(mocks.scheduleChargeNotice).not.toHaveBeenCalled();
  });
});
