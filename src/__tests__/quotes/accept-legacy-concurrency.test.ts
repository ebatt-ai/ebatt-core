/**
 * EBATT-867 — the legacy accept's one guarded `db.batch`, proved against real SQLite.
 *
 * The mock suite (`quote-acceptance.test.ts`) pins the result shape and the zero-change
 * classification; this suite proves the SQL itself: two accepts cannot both win, and a response
 * that moved, expired or was rejected between the pre-read and the batch changes no row.
 *
 * Determinism caveat: node:sqlite is synchronous and the adapter's `batch` commits before the
 * `Promise.all` continuation runs, so the two calls in a "concurrent" case serialise at the batch
 * boundary. That is the reachable interleaving the guards are written for; the suite proves the
 * guard, not two OS-level connections. (Same caveat as `quote-acceptance.test.ts`.)
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { acceptQuoteResponse } from "@/lib/quotes/acceptance-queries";
import { letterInsertStatement, type NewQuoteLetter } from "@/lib/quotes/letter-store";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: { changes: number } };

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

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

const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const responsesDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_responses (");
const requestsDdl = extractDdl(
  "0072_quote-requests-source-type-codification.sql",
  "CREATE TABLE quote_requests_new (",
).replace("quote_requests_new", "quote_requests");

const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

interface Statement {
  bind(...values: unknown[]): Statement;
  first(): Promise<Row | null>;
  all(): Promise<Result>;
  run(): Promise<Result>;
  /** Runs the bound UPDATE and reports the engine's change count (batch builds `meta.changes`). */
  changes(): number;
}

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

/**
 * A D1Database-shaped adapter whose `batch` runs the statements in order inside one transaction and
 * reports each statement's real `changes`; `beforeBatch` mutates stored rows after the pre-reads and
 * before the transaction, which simulates the race the guards must survive.
 */
function adapter(handle: SqliteDb, beforeBatch?: () => void): {
  db: D1Database;
  batchCalls: () => number;
} {
  let batchCalls = 0;
  const prepare = (query: string): Statement => {
    const engine = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number };
    };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      first: async () => engine.all(...args)[0] ?? null,
      all: async () => ({ results: engine.all(...args), success: true, meta: { changes: 0 } }),
      run: async () => {
        const info = engine.run(...args);
        return { results: [], success: true, meta: { changes: Number(info.changes) } };
      },
      changes: () => Number(engine.run(...args).changes),
    };
    return prepared;
  };

  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      batchCalls += 1;
      beforeBatch?.();
      handle.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement) => ({
          results: [],
          success: true,
          meta: { changes: statement.changes() },
        }));
        handle.exec("COMMIT");
        return results;
      } catch (err) {
        handle.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return { db: db as unknown as D1Database, batchCalls: () => batchCalls };
}

const BUYER = "user-b867-buyer";
const QUOTE = "quote-b867-legacy";
const OTHER_QUOTE = "quote-b867-other";
const RESPONSE_A = "resp-b867-a";
const RESPONSE_B = "resp-b867-b";
const MANUFACTURER = 867001;

let handle: SqliteDb;

const rows = (query: string): Row[] => handle.prepare(query).all();

/** The stored state a refusal must not change, in a stable order. */
const snapshot = (): string =>
  JSON.stringify({
    responses: rows(
      "SELECT id, quote_request_id, status, reviewed_at, updated_at, valid_until FROM quote_responses ORDER BY id",
    ),
    quotes: rows(
      "SELECT id, status, accepted_response_id, accepted_at, updated_at FROM quote_requests ORDER BY id",
    ),
  });

function applySchema(): void {
  handle.exec(manufacturersDdl);
  handle.exec(requestsDdl);
  handle.exec(responsesDdl);
  handle.exec(`INSERT INTO manufacturers (id, name, country) VALUES
    (${MANUFACTURER}, ${lit("EBATT-867 probe manufacturer")}, ${lit("AU")});
    INSERT INTO quote_requests (id, user_id, title, source_type, status, quantity) VALUES
      (${lit(QUOTE)}, ${lit(BUYER)}, ${lit("RA-867 legacy RFQ")}, ${lit("manual")},
       ${lit("responses_received")}, 1),
      (${lit(OTHER_QUOTE)}, ${lit(BUYER)}, ${lit("RA-867 other RFQ")}, ${lit("manual")},
       ${lit("draft")}, 1);`);
}

function seedResponse(id: string, status = "submitted"): void {
  handle.exec(`INSERT INTO quote_responses
    (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
     offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
     unit_price_currency, quantity_offered, lead_time_days, status)
    VALUES (${lit(id)}, ${lit(QUOTE)}, ${MANUFACTURER}, '{}', ${lit(`EBATT-867 ${id}`)},
            ${lit("VRLA")}, 200, 12, 150, ${lit("AUD")}, 10, 14, ${lit(status)});`);
}

/** A letter row shaped for the guarded insert; the token is bound by `letterInsertStatement`. */
function letterRow(responseId: string, quoteId = QUOTE): NewQuoteLetter {
  return {
    id: `letter-${responseId}`,
    quoteId,
    responseId,
    templateVersion: "loi@1",
    bodyText: `body-${responseId}`,
    bodySha256: `sha-${responseId}`,
    signatoryName: "Ada Buyer",
    signatoryTitle: "Procurement Lead",
    authorityConfirmed: true,
    consentTextVersion: "loi-authority@1",
    authorisedAt: "2026-12-03T10:00:00Z",
  };
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  // node:sqlite enables foreign keys by default; this suite seeds only the tables the accept reads.
  handle.exec("PRAGMA foreign_keys = OFF");
  applySchema();
  // EBATT-874: the letter insert joins the accept batch, so unlike EBATT-867 this schema applies.
  handle.exec(migrationSql("quote-letters"));
  handle.exec(migrationSql("lead-releases"));
  seedResponse(RESPONSE_A);
  seedResponse(RESPONSE_B);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-867 — legacy accept is one guarded batch (real SQLite)", () => {
  it("should let exactly one of two concurrent accepts with different responses win", async () => {
    const { db } = adapter(handle);

    const results = await Promise.all([
      acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER),
      acceptQuoteResponse(db, QUOTE, RESPONSE_B, BUYER),
    ]);

    const won = results.filter((result) => result.error === null);
    const refused = results.filter((result) => result.error === "already_accepted");
    expect(won).toHaveLength(1);
    expect(refused).toHaveLength(1);

    const responses = rows("SELECT id, status FROM quote_responses ORDER BY id");
    expect(responses.map((row) => row.status)).toEqual(["accepted", "rejected"]);
    const quote = rows("SELECT status, accepted_response_id FROM quote_requests WHERE id = " + lit(QUOTE))[0];
    expect(quote.status).toBe("completed");
    const winner = won[0];
    expect(winner.error).toBeNull();
    expect(quote.accepted_response_id).toBe(
      winner.error === null ? winner.result.acceptedResponse.id : "",
    );
  });

  it("should refuse an accept whose target was rejected after the pre-read and change no row", async () => {
    let afterRace = "";
    const { db } = adapter(handle, () => {
      handle.exec(
        `UPDATE quote_responses SET status = 'rejected' WHERE id = ${lit(RESPONSE_A)}`,
      );
      afterRace = snapshot();
    });

    const result = await acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER);

    expect(result.error).toBe("response_not_submitted");
    expect(snapshot()).toBe(afterRace);
    expect(rows(`SELECT status FROM quote_responses WHERE id = ${lit(RESPONSE_B)}`)[0].status).toBe(
      "submitted",
    );
    expect(rows(`SELECT status FROM quote_requests WHERE id = ${lit(QUOTE)}`)[0].status).toBe(
      "responses_received",
    );
  });

  it("should refuse an accept whose quote completed after the pre-read and change no response", async () => {
    let afterRace = "";
    const { db } = adapter(handle, () => {
      handle.exec(
        `UPDATE quote_requests SET status = 'completed', accepted_response_id = ${lit(RESPONSE_B)}
          WHERE id = ${lit(QUOTE)}`,
      );
      afterRace = snapshot();
    });

    const result = await acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER);

    expect(result.error).toBe("already_accepted");
    expect(snapshot()).toBe(afterRace);
  });

  it("should refuse a quote already completed on the pre-read without opening a batch", async () => {
    handle.exec(
      `UPDATE quote_requests SET status = 'completed', accepted_response_id = ${lit(RESPONSE_B)}
        WHERE id = ${lit(QUOTE)}`,
    );
    const before = snapshot();
    const { db, batchCalls } = adapter(handle);

    const result = await acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER);

    expect(result.error).toBe("already_accepted");
    expect(batchCalls()).toBe(0);
    expect(snapshot()).toBe(before);
  });

  it("should let exactly one of two concurrent accepts with the same response win", async () => {
    const { db } = adapter(handle);

    const results = await Promise.all([
      acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER),
      acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER),
    ]);

    expect(results.filter((result) => result.error === null)).toHaveLength(1);
    expect(results.filter((result) => result.error === "already_accepted")).toHaveLength(1);
    expect(rows("SELECT id FROM quote_responses WHERE status = 'accepted'")).toHaveLength(1);
  });

  it("should refuse a target that expired after the pre-read and change no row", async () => {
    let afterRace = "";
    const { db } = adapter(handle, () => {
      handle.exec(
        `UPDATE quote_responses SET valid_until = 1 WHERE id = ${lit(RESPONSE_A)}`,
      );
      afterRace = snapshot();
    });

    const result = await acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER);

    expect(result.error).toBe("response_expired");
    expect(snapshot()).toBe(afterRace);
  });

  it("should refuse a target moved to another quote after the pre-read and change no row", async () => {
    let afterRace = "";
    const { db } = adapter(handle, () => {
      handle.exec(
        `UPDATE quote_responses SET quote_request_id = ${lit(OTHER_QUOTE)}
          WHERE id = ${lit(RESPONSE_A)}`,
      );
      afterRace = snapshot();
    });

    const result = await acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER);

    expect(result.error).toBe("response_quote_mismatch");
    expect(snapshot()).toBe(afterRace);
  });

  it("should store one letter for the winning accept and none for the losing one", async () => {
    const { db } = adapter(handle);
    let token: unknown = null;

    const buildFor = (responseId: string) => (acceptToken: number) => {
      token = acceptToken;
      return [letterInsertStatement(db, letterRow(responseId), acceptToken)];
    };

    const results = await Promise.all([
      acceptQuoteResponse(db, QUOTE, RESPONSE_A, BUYER, undefined, undefined, buildFor(RESPONSE_A)),
      acceptQuoteResponse(db, QUOTE, RESPONSE_B, BUYER, undefined, undefined, buildFor(RESPONSE_B)),
    ]);

    const won = results.find((result) => result.error === null);
    if (won === undefined) throw new Error("expected one accept to win");
    expect(typeof token).toBe("number");

    const letters = rows("SELECT id, quote_id, response_id, body_sha256 FROM quote_letters");
    expect(letters).toHaveLength(1);
    expect(letters[0].quote_id).toBe(QUOTE);
    expect(letters[0].response_id).toBe(won.result.acceptedResponse.id);
  });

  it("should insert no letter through the guard when the quote did not complete", async () => {
    const { db } = adapter(handle);

    const results = await db.batch([
      letterInsertStatement(db, letterRow(RESPONSE_A), Math.floor(Date.now() / 1000)),
    ]);

    expect(results[0]?.meta?.changes).toBe(0);
    expect(rows("SELECT id FROM quote_letters")).toHaveLength(0);
    expect(rows(`SELECT status FROM quote_requests WHERE id = ${lit(QUOTE)}`)[0].status).toBe(
      "responses_received",
    );
  });
});
