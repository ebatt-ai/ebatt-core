/**
 * EBATT-903 Sprint 2: the vendor's receipt and close library (spec §5 Sprint 2 tests 1–8).
 *
 * `receiveCharge` and `closeCharge` run for real against an in-memory database built from migration
 * 0126 over stub parents. The D1 adapter executes every `batch()` statement through node:sqlite's
 * `run()` so the zero-change split `settle` classifies and the FK rollback can be asserted (T1, T5).
 * `readChargeById` stays real, so test 5's buyer-side caller exercises the buyer branch rather than a
 * mock. `loadRfqForSeller` is not called by either function, so no quote-create mock is needed.
 * Does NOT prove a route, the HTTP envelope or D1 on the edge (the accept-route suite and §8.A).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { extractStringLiterals } from "../../../scripts/lib/sql-string-literals";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { CHARGE_TRANSITIONS } from "@/lib/engineering-charge/transitions";
import { closeCharge, receiveCharge } from "@/lib/engineering-charge/vendor-actions";

const mocks = vi.hoisted(() => ({ scheduleChargeNotice: vi.fn() }));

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
    // D1 runs a batch atomically; stop at the first throw and roll it back (T1, T5).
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

function actor(role: string | null, orgId = "org_v"): ActorContext {
  return { org: { id: orgId }, membershipRole: role } as unknown as ActorContext;
}

interface ChargeSeed {
  id?: string;
  rfqId?: string;
  vendorOrgId?: string;
  buyerOrgId?: string;
  status?: string;
  amountMinor?: number | null;
  currency?: string | null;
  acceptedAmountMinor?: number | null;
  acceptedCurrency?: string | null;
  closedNote?: string | null;
}

function seedCharge(seed: ChargeSeed = {}): string {
  const id = seed.id ?? "ec_1";
  const rfqId = seed.rfqId ?? "rfq_1";
  const at = SEED_AT;
  // The quote_requests FK is enforced; INSERT OR IGNORE lets several charges share one RFQ.
  db.exec(`INSERT OR IGNORE INTO quote_requests (id, buyer_name, buyer_company)
      VALUES (${lit(rfqId)}, 'Jo Buyer', 'Acme Ltd');
    INSERT INTO engineering_charges
      (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
       amount_minor, currency, accepted_amount_minor, accepted_currency, closed_note,
       created_at, updated_at)
      VALUES (${lit(id)}, ${lit(rfqId)}, 'site_1', ${lit(seed.vendorOrgId ?? "org_v")},
        ${lit(seed.buyerOrgId ?? "org_b")}, 'user_b', ${lit(seed.status ?? "requested")},
        ${sqlVal(seed.amountMinor ?? null)}, ${sqlVal(seed.currency ?? null)},
        ${sqlVal(seed.acceptedAmountMinor ?? null)}, ${sqlVal(seed.acceptedCurrency ?? null)},
        ${sqlVal(seed.closedNote ?? null)}, ${lit(at)}, ${lit(at)})`);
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
    INSERT INTO tenants (id, display_name) VALUES ('site_1', 'Volt Site');
    INSERT INTO organisations (id) VALUES ('org_v'), ('org_b'), ('org_other');
    INSERT INTO users (id) VALUES
      ('user_owner'), ('user_admin'), ('user_member'), ('user_viewer'), ('user_b');
  `);
  d1 = adapter(db);
  mocks.scheduleChargeNotice.mockReset();
});

afterEach(() => {
  db.close();
});

describe("EBATT-903 Sprint 2 — vendor receipt/close library", () => {
  it("1: receive from accepted copies the accepted amount and writes one receive event", async () => {
    const id = seedCharge({
      status: "accepted", amountMinor: 123456, currency: "AUD",
      acceptedAmountMinor: 123456, acceptedCurrency: "AUD",
    });
    const result = await receiveCharge(d1, actor("owner"), "user_owner", id, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected receipt to succeed");
    expect(result.read.viewer).toBe("vendor");

    const row = charge(id);
    expect(row.status).toBe("received");
    expect(row.received_amount_minor).toBe(123456);
    expect(row.received_currency).toBe("AUD");
    expect(row.received_at).toBe(NOW.toISOString());
    expect(row.updated_at).toBe(NOW.toISOString());

    const event = events(id);
    expect(event).toHaveLength(1);
    expect(event[0]).toMatchObject({
      charge_id: id, event: "receive", actor_side: "vendor", actor_user_id: "user_owner",
      amount_minor: 123456, currency: "AUD", notice_status: null,
    });
    expect(event[0].at).toBe(NOW.toISOString());
  });

  it.each(["offered", "received", "declined", "vendor_closed"])(
    "2: receive from %s is illegal_state and writes nothing",
    async (status) => {
      const id = seedCharge({
        status, amountMinor: 500, currency: "AUD",
        acceptedAmountMinor: 500, acceptedCurrency: "AUD",
      });
      const result = await receiveCharge(d1, actor("owner"), "user_owner", id, NOW);
      expect(result).toEqual({ ok: false, reason: "illegal_state" });
      expect(charge(id).status).toBe(status);
      expect(events(id)).toHaveLength(0);
    },
  );

  it("2: received from an accepted row with null accepted fields refuses", async () => {
    const id = seedCharge({ status: "accepted" });
    const result = await receiveCharge(d1, actor("owner"), "user_owner", id, NOW);
    expect(result).toEqual({ ok: false, reason: "illegal_state" });
    expect(charge(id).status).toBe("accepted");
    expect(events(id)).toHaveLength(0);
  });

  it.each(["requested", "offered", "waived", "accepted", "received"])(
    "3: close from %s sets vendor_closed, stores the note and writes one close event",
    async (status) => {
      const id = seedCharge({
        status, amountMinor: 500, currency: "AUD",
        acceptedAmountMinor: status === "received" ? 500 : null,
        acceptedCurrency: status === "received" ? "AUD" : null,
      });
      const result = await closeCharge(
        d1, actor("owner"), "user_owner", { chargeId: id, note: "RA-NR3-CLOSE-MARKER" }, NOW,
      );
      expect(result.ok).toBe(true);

      const row = charge(id);
      expect(row.status).toBe("vendor_closed");
      expect(row.closed_note).toBe("RA-NR3-CLOSE-MARKER");
      expect(row.updated_at).toBe(NOW.toISOString());
      const event = events(id);
      expect(event).toHaveLength(1);
      expect(event[0]).toMatchObject({
        event: "close", actor_side: "vendor", actor_user_id: "user_owner",
        amount_minor: null, currency: null,
      });
    },
  );

  it.each(["delivered", "declined", "withdrawn", "vendor_closed"])(
    "4: close from %s is illegal_state and writes nothing",
    async (status) => {
      const id = seedCharge({ status, amountMinor: 500, currency: "AUD" });
      const result = await closeCharge(
        d1, actor("owner"), "user_owner", { chargeId: id, note: "nope" }, NOW,
      );
      expect(result).toEqual({ ok: false, reason: "illegal_state" });
      expect(charge(id).status).toBe(status);
      expect(events(id)).toHaveLength(0);
    },
  );

  it("5: member/viewer are forbidden; buyer, foreign org and unknown id are not_found", async () => {
    const id = seedCharge({
      status: "accepted", acceptedAmountMinor: 500, acceptedCurrency: "AUD",
    });
    const seen = { chargeId: id, note: "nope" };

    expect(await receiveCharge(d1, actor("member"), "user_member", id, NOW)).toEqual({
      ok: false, reason: "forbidden",
    });
    expect(await receiveCharge(d1, actor("viewer"), "user_viewer", id, NOW)).toEqual({
      ok: false, reason: "forbidden",
    });
    // A buyer-side caller resolves through readChargeById's buyer branch.
    expect(await receiveCharge(d1, actor("owner", "org_b"), "user_b", id, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await closeCharge(d1, actor("owner", "org_other"), "user_b", seen, NOW)).toEqual({
      ok: false, reason: "not_found",
    });
    expect(await closeCharge(d1, actor("owner"), "user_owner",
      { ...seen, chargeId: "ec_unknown" }, NOW)).toEqual({ ok: false, reason: "not_found" });

    expect(charge(id).status).toBe("accepted");
    expect(events()).toHaveLength(0);
  });

  it("6: a second receipt writes no second receive event", async () => {
    const id = seedCharge({
      status: "accepted", acceptedAmountMinor: 123456, acceptedCurrency: "AUD",
    });
    expect((await receiveCharge(d1, actor("owner"), "user_owner", id, NOW)).ok).toBe(true);
    const second = await receiveCharge(d1, actor("admin"), "user_admin", id, LATER);
    expect(second).toEqual({ ok: false, reason: "illegal_state" });
    expect(charge(id).status).toBe("received");
    expect(events(id).filter((event) => event.event === "receive")).toHaveLength(1);
  });

  it("7: the receive event carries the row's received values and the acting vendor user", async () => {
    const id = seedCharge({
      status: "accepted", acceptedAmountMinor: 654321, acceptedCurrency: "AUD",
    });
    await receiveCharge(d1, actor("admin"), "user_admin", id, NOW);
    const row = charge(id);
    const event = events(id)[0];
    expect(event.amount_minor).toBe(row.received_amount_minor);
    expect(event.currency).toBe(row.received_currency);
    expect(event.actor_user_id).toBe("user_admin");
  });

  it("8: a ghost user rolls the batch back; every UPDATE names vendor_org_id", async () => {
    const id = seedCharge({
      status: "accepted", acceptedAmountMinor: 500, acceptedCurrency: "AUD",
    });
    await expect(receiveCharge(d1, actor("owner"), "ghost_user", id, NOW)).rejects.toThrow();
    expect(charge(id).status).toBe("accepted");
    expect(charge(id).received_amount_minor).toBeNull();
    expect(events(id)).toHaveLength(0);

    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/vendor-actions.ts"), "utf-8",
    );
    const { literals } = extractStringLiterals(source);
    const chargeLiterals = literals.filter(({ text }) =>
      /\b(?:FROM|UPDATE)\s+engineering_charges\b/.test(text),
    );
    const updates = chargeLiterals.filter(({ text }) =>
      /^\s*UPDATE engineering_charges/.test(text),
    );
    expect(updates).toHaveLength(5);
    for (const { text, line } of updates) {
      expect(text, `line ${line} names no vendor predicate`).toContain("vendor_org_id");
    }
    for (const { text, line } of literals) {
      expect(text, `line ${line} names quote_requests`).not.toContain("quote_requests");
    }

    const statusSets = literals
      .map(({ text }) => text)
      .filter((text) => /^\('(?:[a-z_]+)'(?:,\s*'[a-z_]+')*\)$/.test(text));
    const one = statusSets.find((text) => [...text.matchAll(/'([a-z_]+)'/g)].length === 1);
    const five = statusSets.find((text) => [...text.matchAll(/'([a-z_]+)'/g)].length === 5);
    expect([...(one?.matchAll(/'([a-z_]+)'/g) ?? [])].map((m) => m[1]))
      .toEqual([...CHARGE_TRANSITIONS.receive.from]);
    expect([...(five?.matchAll(/'([a-z_]+)'/g) ?? [])].map((m) => m[1]))
      .toEqual([...CHARGE_TRANSITIONS.close.from]);
  });

  it("13: receive and close schedule one notice each; a refused repeat schedules nothing", async () => {
    const id = seedCharge({
      status: "accepted", acceptedAmountMinor: 123456, acceptedCurrency: "AUD",
    });

    const received = await receiveCharge(d1, actor("owner"), "user_owner", id, NOW);
    expect(received.ok).toBe(true);
    const receiveEvent = events(id).find((event) => event.event === "receive");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(id, receiveEvent?.id, "receive");

    mocks.scheduleChargeNotice.mockClear();
    const closed = await closeCharge(d1, actor("admin"), "user_admin",
      { chargeId: id, note: "closing" }, LATER);
    expect(closed.ok).toBe(true);
    const closeEvent = events(id).find((event) => event.event === "close");
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledTimes(1);
    expect(mocks.scheduleChargeNotice).toHaveBeenCalledWith(id, closeEvent?.id, "close");

    mocks.scheduleChargeNotice.mockClear();
    expect(await closeCharge(d1, actor("owner"), "user_owner",
      { chargeId: id, note: "again" }, new Date(LATER.getTime() + 60_000)))
      .toEqual({ ok: false, reason: "illegal_state" });
    expect(mocks.scheduleChargeNotice).not.toHaveBeenCalled();
  });
});
