/**
 * Recorder-D1 tests for the operator review queue (EBATT-671 Sprint 5, plan
 * Q1–Q8). The functions are SQL emitters around one read and one batch, so the
 * mock records prepare/bind/batch; no in-memory store (the queries.test.ts
 * pattern). Guard behaviour on a real engine lives in review-queue-sqlite.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import type { DcSystemRow } from "../types";
import {
  hashPendingRows,
  listPendingPublications,
  reviewPendingPublication,
} from "../review-queue";

interface RecordedStatement {
  sql: string;
  binds: unknown[];
}

const meta = (changes: number) => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: changes,
  last_row_id: 0,
  changes,
});

function recorderDb(options: {
  allRows?: unknown[];
  firstResult?: unknown;
  batchChanges?: number[];
  batchError?: Error;
} = {}): {
  db: D1Database;
  prepared: RecordedStatement[];
  batches: RecordedStatement[][];
} {
  const prepared: RecordedStatement[] = [];
  const batches: RecordedStatement[][] = [];
  function prepare(sql: string) {
    const record: RecordedStatement = { sql, binds: [] };
    prepared.push(record);
    const statement = {
      record,
      bind(...args: unknown[]) {
        record.binds = args;
        return statement;
      },
      async all() {
        return { results: options.allRows ?? [], success: true, meta: meta(0) };
      },
      async first() {
        return options.firstResult ?? null;
      },
    };
    return statement;
  }
  const db = {
    prepare,
    async batch(statements: Array<{ record: RecordedStatement }>) {
      batches.push(statements.map((statement) => statement.record));
      if (options.batchError) throw options.batchError;
      return statements.map((statement, index) => {
        const changes = options.batchChanges?.[index] ?? 0;
        // Model a RETURNING statement: its rows are what the module counts, not meta.changes
        // (workerd D1 inflates the latter with the 0092 trigger's write).
        const returned = /\bRETURNING\b/i.test(statement.record.sql)
          ? Array.from({ length: changes }, (_, rowIndex) => ({ id: rowIndex + 1 }))
          : [];
        return { results: returned, success: true, meta: meta(changes) };
      });
    },
  };
  return { db: db as unknown as D1Database, prepared, batches };
}

let nextRowId = 1;
function row(overrides: Partial<DcSystemRow> = {}): DcSystemRow {
  const id = overrides.id ?? nextRowId++;
  return {
    id,
    battery_voltage: 48,
    charger_amps: 100,
    battery_capacity_amp_hours: 200,
    charger_enclosure_height_mm: 2100,
    charger_enclosure_width_mm: 800,
    charger_enclosure_depth_mm: 800,
    charger_enclosure_description: "Floor-standing",
    battery_enclosure_height_mm: 2100,
    battery_enclosure_width_mm: 1200,
    battery_enclosure_depth_mm: 800,
    battery_enclosure_description: "Battery cabinet",
    charger_input_supply: 3,
    charger_input_mcb_poles_count: 3,
    charger_input_mcb_poles_rating: 32,
    vendor_description: "Kereru Power",
    country_of_origin: "New Zealand",
    origin_lat_lng: "1.342051, 103.942513",
    total_price: 1000,
    currency_type: "AUD",
    review_status: "unreviewed",
    data_vintage: "2026",
    created_at: "2026-01-01 00:00:00",
    publisher_org_id: "org_kereru",
    manufacturer_id: null,
    system_code: `RA671-${id}`,
    version: 1,
    status: "pending_review",
    published_at: null,
    superseded_by: null,
    weight_kg: null,
    heat_output_w: null,
    battery_chemistry: null,
    battery_model: null,
    charger_model: null,
    market_countries: '["AU","NZ"]',
    price_minor: 100_000,
    row_version: 1,
    ...overrides,
  };
}

const approve = async (ids: number[], queueHash: string, userId = "u-op") => ({
  userId,
  orgId: "org_kereru",
  action: "approve" as const,
  ids,
  queueHash,
});

describe("listPendingPublications (Q1–Q2)", () => {
  it("Q1: groups one SELECT's rows per org and strips org_name from every row", async () => {
    const acme = row({ id: 10, publisher_org_id: "org_acme", system_code: "RA671-10" });
    const kereruA = row({ id: 20, system_code: "RA671-20" });
    const kereruB = row({ id: 21, system_code: "RA671-21" });
    const { db, prepared } = recorderDb({
      allRows: [
        { ...acme, org_name: "Acme Co" },
        { ...kereruA, org_name: "Kereru Power" },
        { ...kereruB, org_name: "Kereru Power" },
      ],
    });

    const publications = await listPendingPublications(db);

    expect(prepared).toHaveLength(1);
    expect(prepared[0].sql).toContain("ORDER BY o.name, o.id, d.id");
    expect(prepared[0].sql).toContain("d.status = 'pending_review'");
    expect(publications.map((entry) => entry.orgName)).toEqual(["Acme Co", "Kereru Power"]);
    expect(publications[0]).toMatchObject({
      orgId: "org_acme",
      rowCount: 1,
      ids: [10],
    });
    expect(publications[1]).toMatchObject({
      orgId: "org_kereru",
      rowCount: 2,
      ids: [20, 21],
    });
    for (const publication of publications) {
      expect(publication.queueHash).toMatch(/^[0-9a-f]{64}$/);
      for (const stored of publication.rows) {
        expect(stored).not.toHaveProperty("org_name");
      }
    }
  });

  it("Q2: no pending rows → []", async () => {
    const { db } = recorderDb({ allRows: [] });
    await expect(listPendingPublications(db)).resolves.toEqual([]);
  });
});

describe("hashPendingRows (Q3)", () => {
  it("Q3: 64 lower-case hex, stable under row and key order, changes with one field", async () => {
    const first = row({ id: 1 });
    const second = row({ id: 2, battery_capacity_amp_hours: 250 });
    const hash = await hashPendingRows([first, second]);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashPendingRows([second, first])).toBe(hash);
    const reordered = Object.fromEntries(
      Object.entries(first).reverse(),
    ) as unknown as DcSystemRow;
    expect(await hashPendingRows([reordered, second])).toBe(hash);
    expect(await hashPendingRows([{ ...first, total_price: 1001 }, second])).not.toBe(hash);
  });
});

describe("reviewPendingPublication (Q4–Q8)", () => {
  it("Q4: a matching hash and id set binds userId, orgId, operator org and ids into one guarded batch", async () => {
    const pending = [row({ id: 1 }), row({ id: 2 })];
    const queueHash = await hashPendingRows(pending);
    const { db, batches } = recorderDb({
      allRows: pending,
      batchChanges: [1, 2],
    });

    const outcome = await reviewPendingPublication(db, await approve([2, 1], queueHash));

    expect(outcome).toEqual({
      kind: "reviewed",
      orgId: "org_kereru",
      action: "approve",
      requested: 2,
      rows: 2,
    });
    expect(batches).toHaveLength(1);
    // One fingerprint check, one status UPDATE, then brand + product for the two codes.
    expect(batches[0]).toHaveLength(4);
    expect(batches[0][2].sql).toMatch(/^INSERT INTO brands \(/);
    expect(batches[0][3].sql).toMatch(/^INSERT INTO products \(/);
    const [check, statement] = batches[0];
    expect(check.binds).toEqual(["org_kereru", 2, 1, 1, 2, 1]);
    expect(check.sql).toContain("(f.id, f.row_version) IN (VALUES (?3, ?4), (?5, ?6))");
    expect(check.sql).toContain("THEN row_version END");
    expect(check.sql).toContain(
      "WHERE id = (SELECT MIN(id) FROM dc_systems WHERE publisher_org_id = ?1)",
    );
    expect(statement.binds).toEqual(["u-op", "org_kereru", OPERATOR_ORG_ID, 1, 2]);
    expect(statement.sql).toContain("THEN 'published' END");
    expect(statement.sql).toContain("published_at = datetime('now')");
    expect(statement.sql).toContain("u.role IN ('admin','super_admin')");
    expect(statement.sql).toContain("o.kind = 'operator' AND o.status = 'active'");
    expect(statement.sql).toContain("publisher_org_id = ?2 AND status = 'pending_review'");
    expect(statement.sql).toContain("RETURNING id");
  });

  it("Q5: reject writes withdrawn and never stamps published_at", async () => {
    const pending = [row({ id: 3 })];
    const queueHash = await hashPendingRows(pending);
    const { db, batches } = recorderDb({ allRows: pending, batchChanges: [1, 1] });

    const outcome = await reviewPendingPublication(db, {
      ...(await approve([3], queueHash)),
      action: "reject",
    });

    expect(outcome).toMatchObject({ kind: "reviewed", action: "reject", rows: 1 });
    expect(batches[0][1].sql).toContain("THEN 'withdrawn' END");
    expect(batches[0][1].sql).not.toContain("datetime('now')");
  });

  it("Q6: a wrong hash or a different id set is stale, and no batch runs", async () => {
    const pending = [row({ id: 1 }), row({ id: 2 })];
    const queueHash = await hashPendingRows(pending);

    for (const candidate of [
      "0".repeat(64),
      queueHash.replace(/[0-9a-f]/, (c) => (c === "0" ? "1" : "0")),
    ]) {
      const { db, batches } = recorderDb({ allRows: pending });
      await expect(reviewPendingPublication(db, await approve([1, 2], candidate))).resolves.toEqual({
        kind: "stale",
      });
      expect(batches).toHaveLength(0);
    }

    for (const ids of [[1], [1, 2, 3], [1, 99], [1, 1]]) {
      const { db, batches } = recorderDb({ allRows: pending });
      await expect(reviewPendingPublication(db, await approve(ids, queueHash))).resolves.toEqual({
        kind: "stale",
      });
      expect(batches).toHaveLength(0);
    }
  });

  it("Q7: 250 ids become six checks, three status UPDATEs and six registry statements (98/98/54)", async () => {
    const pending = Array.from({ length: 250 }, (_, index) => row({ id: index + 1 }));
    const queueHash = await hashPendingRows(pending);
    const { db, batches } = recorderDb({
      allRows: pending,
      batchChanges: [1, 1, 1, 1, 1, 1, 97, 97, 56],
    });

    const outcome = await reviewPendingPublication(
      db,
      await approve(
        pending.map((stored) => stored.id),
        queueHash,
      ),
    );

    expect(outcome).toMatchObject({ kind: "reviewed", requested: 250, rows: 250 });
    expect(batches).toHaveLength(1);
    // 6 checks + 3 status UPDATEs + ceil(250 / 98) = 3 chunks × (brand + product).
    expect(batches[0]).toHaveLength(15);
    expect(batches[0].map((statement) => statement.binds.length)).toEqual([
      100, 100, 100, 100, 100, 12, 100, 100, 59, 99, 99, 99, 99, 55, 55,
    ]);
  });

  it("Q8: a status abort with a failed guard re-read is forbidden; a passing re-read rethrows", async () => {
    const pending = [row({ id: 1 })];
    const queueHash = await hashPendingRows(pending);
    const abort = new Error("D1_ERROR: NOT NULL constraint failed: dc_systems.status");

    const forbidden = recorderDb({ allRows: pending, batchError: abort, firstResult: null });
    await expect(
      reviewPendingPublication(forbidden.db, await approve([1], queueHash)),
    ).resolves.toEqual({ kind: "forbidden" });
    expect(forbidden.prepared.at(-1)?.sql).toContain("SELECT 1 AS ok WHERE");

    const rethrow = recorderDb({ allRows: pending, batchError: abort, firstResult: { ok: 1 } });
    await expect(reviewPendingPublication(rethrow.db, await approve([1], queueHash))).rejects.toBe(
      abort,
    );

    const other = recorderDb({
      allRows: pending,
      batchError: new Error("D1_ERROR: database is locked"),
    });
    await expect(reviewPendingPublication(other.db, await approve([1], queueHash))).rejects.toThrow(
      "database is locked",
    );

    const stale = recorderDb({
      allRows: pending,
      batchError: new Error("D1_ERROR: NOT NULL constraint failed: dc_systems.row_version"),
    });
    await expect(reviewPendingPublication(stale.db, await approve([1], queueHash))).resolves.toEqual({
      kind: "stale",
    });
    expect(stale.prepared.map((statement) => statement.sql).join("\n")).not.toContain(
      "SELECT 1 AS ok",
    );
  });

  it("Q9: only the status UPDATE results count as reviewed rows, not the checks or the registry", async () => {
    const pending = [row({ id: 1 }), row({ id: 2 })];
    const queueHash = await hashPendingRows(pending);
    const { db } = recorderDb({ allRows: pending, batchChanges: [1, 1] });

    await expect(reviewPendingPublication(db, await approve([1, 2], queueHash))).resolves.toEqual({
      kind: "reviewed",
      orgId: "org_kereru",
      action: "approve",
      requested: 2,
      rows: 1,
    });
  });
});
