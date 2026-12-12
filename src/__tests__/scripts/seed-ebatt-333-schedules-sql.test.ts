/**
 * EBATT-399 — SQL-shape guard for `scripts/seed-ebatt-333-schedules-e2e.ts`.
 *
 * That seed used to forge its own buyer, session and project in the 333e…
 * namespace and clean them up by identity, plus its documents by `project_id`.
 * It now CONSUMES the shared runtime-acceptance identity instead, which makes
 * three previously-harmless shapes destructive:
 *
 *   1. Non-destruction. The project is now the SHARED fixture project and also
 *      holds the EBATT-345 FLOOR document (doc_register 339e…0021) that
 *      ebatt-332's RA-1/RA-2/RA-4 depend on. A `DELETE FROM users` /
 *      `user_sessions` / `project_contexts`, or any project-scoped document
 *      delete, would wipe shared fixtures on every run — and the failure
 *      surfaces three gates away as an unrelated 404/500.
 *   2. STRICT typing. `quote_requests` is STRICT since migration 0072, with
 *      `created_at`/`updated_at` as INTEGER. `datetime('now')` returns TEXT and
 *      fails STRICT. This seed now emits TWO `quote_requests` INSERTs, so the
 *      wrong idiom has two places to land.
 *   3. No-collateral exports. The CI seed step forwards
 *      `grep '^export E2E_' … >> "$GITHUB_ENV"`, and `E2E_RFQ_ID` /
 *      `E2E_MFR_SESSION` / `E2E_NONTARGET_MFR_SESSION` are the `test.skip`
 *      guards for Playwright specs that are meant to keep self-skipping.
 *      Printing them converts skipped rows into failing ones.
 *
 * Static / pure-string only: this test calls the exported builders and reads
 * source text. It never touches D1, wrangler or the network. Importing either
 * seed module is safe because of their invoked-directly guards (`main()` runs
 * only when `process.argv[1]` matches the seed's own filename — under vitest
 * that is the vitest binary). Same convention as the sibling guards in this
 * directory.
 *
 * The string helpers below are deliberately DUPLICATED from
 * `seed-runtime-acceptance-sql.test.ts` rather than imported: they are
 * file-local and unexported there, and that file is out of scope for this spec.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FIXTURE,
  buildSeedSql,
  buildCleanupSql,
} from "../../../scripts/seed-ebatt-333-schedules-e2e";
import { FIXTURE as RA_FIXTURE } from "../../../scripts/seed-runtime-acceptance-e2e";
import { QUOTE_SOURCE_TYPES } from "@/lib/quotes/schemas";

const SEED_PATH = join(
  process.cwd(),
  "scripts",
  "seed-ebatt-333-schedules-e2e.ts",
);

const seedSql = buildSeedSql(FIXTURE);
const cleanupSql = buildCleanupSql(FIXTURE);

/**
 * EVERY `INSERT INTO quote_requests` statement in the seed batch, in emission
 * order.
 *
 * Deliberately not the sibling's `indexOf(...)` one-shot helper: this seed
 * emits TWO such statements (project-linked and orphan), and a first-match
 * helper would silently only ever inspect the project-linked one — cases 7 and
 * 9 would pass while the orphan INSERT was malformed.
 */
function quoteInsertStatements(): string[] {
  const statements: string[] = [];
  let from = 0;
  for (;;) {
    const start = seedSql.indexOf("INSERT INTO quote_requests", from);
    if (start === -1) break;
    const end = seedSql.indexOf(";", start);
    expect(end, "a quote_requests INSERT is unterminated").toBeGreaterThan(
      start,
    );
    statements.push(seedSql.slice(start, end + 1));
    from = end + 1;
  }
  return statements;
}

/** Split a SQL list on top-level commas, respecting '…' literals and parens. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuote = false;
  for (const ch of list) {
    if (ch === "'") inQuote = !inQuote;
    if (!inQuote && ch === "(") depth += 1;
    if (!inQuote && ch === ")") depth -= 1;
    if (!inQuote && depth === 0 && ch === ",") {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current.trim());
  return parts;
}

/** The parenthesised column list of an INSERT statement. */
function columnsOf(stmt: string): string[] {
  const open = stmt.indexOf("(");
  const close = stmt.indexOf(")", open);
  return splitTopLevel(stmt.slice(open + 1, close));
}

/** The first parenthesised VALUES tuple of an INSERT statement. */
function firstValuesTupleOf(stmt: string): string[] {
  const valuesAt = stmt.indexOf("VALUES");
  const open = stmt.indexOf("(", valuesAt);
  let depth = 0;
  let close = -1;
  for (let i = open; i < stmt.length; i += 1) {
    if (stmt[i] === "(") depth += 1;
    else if (stmt[i] === ")") {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    }
  }
  expect(close, "VALUES tuple is unterminated").toBeGreaterThan(open);
  return splitTopLevel(stmt.slice(open + 1, close));
}

/**
 * Comment-stripped source, so prose that merely NAMES a forbidden variable
 * cannot false-match. The seed's own export-block comment explains WHY the
 * E2E_ names are gone, so it mentions them; a raw-source assertion would fail
 * on that comment. Three stages (SQL `--`, block/JSDoc, then TS `//` with a
 * `[^:]` guard so `://` in URLs survives), mirroring
 * `seed-runtime-acceptance-sql.test.ts:125-130`.
 */
function stripComments(source: string): string {
  return source
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

const strippedSource = stripComments(readFileSync(SEED_PATH, "utf-8"));

describe("seed-ebatt-333: cleanup never destroys the shared RA fixtures", () => {
  // Case 1.
  it.each([
    ["users", /DELETE\s+FROM\s+users\b/],
    ["user_sessions", /DELETE\s+FROM\s+user_sessions\b/],
    ["project_contexts", /DELETE\s+FROM\s+project_contexts\b/],
  ])("never deletes from %s", (_table, pattern) => {
    expect(cleanupSql).not.toMatch(pattern);
  });

  // Case 2.
  it("scopes no delete by the shared project id", () => {
    // Document rows are reached through rfq_schedule_documents.quote_request_id
    // instead — see the seed's cleanup comment.
    expect(cleanupSql).not.toContain(`project_id = '${RA_FIXTURE.projectId}'`);
    expect(cleanupSql).not.toMatch(/WHERE\s+project_id\s*=/);
  });

  it("reaches document rows through the rfq_schedule_documents link table", () => {
    // The positive counterpart to case 2: forbidding the project-scoped delete
    // is only safe because this scoped one exists. Without it a re-run after a
    // completed round-trip leaves doc_register rows behind and the cleanup is
    // no longer idempotent.
    for (const table of ["doc_versions", "revision_events", "doc_register"]) {
      expect(cleanupSql).toMatch(
        new RegExp(
          `DELETE FROM ${table}\\s+WHERE \\w+\\s+IN \\(SELECT doc_id FROM rfq_schedule_documents`,
        ),
      );
    }
    // The link rows are deleted LAST — they are read by all three statements
    // above. Legal only under the deferred-FK pragma.
    expect(cleanupSql).toContain("PRAGMA defer_foreign_keys = TRUE");
    const linkDeleteAt = cleanupSql.indexOf(
      "DELETE FROM rfq_schedule_documents",
    );
    const registerAt = cleanupSql.indexOf("DELETE FROM doc_register");
    expect(linkDeleteAt).toBeGreaterThan(registerAt);
  });
});

describe("seed-ebatt-333: consumes the shared identity", () => {
  // Case 4.
  it("binds the buyer, session and project to RA_FIXTURE", () => {
    expect(FIXTURE.ownerId).toBe(RA_FIXTURE.userId);
    expect(FIXTURE.ownerSessionId).toBe(RA_FIXTURE.sessionId);
    expect(FIXTURE.projectContextId).toBe(RA_FIXTURE.projectId);
    expect(FIXTURE.tenantId).toBe(RA_FIXTURE.tenantId);
  });

  // Case 3.
  it.each(["users", "user_sessions", "project_contexts"])(
    "forges no %s row of its own",
    (table) => {
      expect(seedSql).not.toMatch(
        new RegExp(`INSERT\\s+(OR\\s+IGNORE\\s+)?INTO\\s+${table}\\b`),
      );
    },
  );

  // Case 5.
  it("binds the project-linked RFQ's project_id to RA_FIXTURE.projectId", () => {
    const [projectLinked] = quoteInsertStatements();
    const columns = columnsOf(projectLinked);
    const values = firstValuesTupleOf(projectLinked);
    expect(values.length).toBe(columns.length);
    expect(columns).toContain("project_id");
    expect(values[columns.indexOf("project_id")]).toBe(
      `'${RA_FIXTURE.projectId}'`,
    );
    expect(values[columns.indexOf("user_id")]).toBe(`'${RA_FIXTURE.userId}'`);
  });
});

describe("seed-ebatt-333: the ebatt-334 orphan RFQ", () => {
  // Case 7.
  it("emits exactly two quote_requests INSERTs, the second omitting project_id", () => {
    const statements = quoteInsertStatements();
    expect(statements.length).toBe(2);

    const orphanColumns = columnsOf(statements[1]);
    // Omitted, not NULL-valued: the column must be absent so it takes its
    // nullable default (migration 0028).
    expect(orphanColumns).not.toContain("project_id");
    expect(orphanColumns).toEqual([
      "id",
      "user_id",
      "title",
      "source_type",
      "status",
    ]);
    expect(statements[1]).toContain(`'${FIXTURE.orphanRfqId}'`);
  });

  // Case 9.
  it("never uses datetime('now') in either STRICT quote_requests INSERT", () => {
    // Both statements target the STRICT table; created_at/updated_at must take
    // their unixepoch() defaults rather than a TEXT datetime('now').
    for (const stmt of quoteInsertStatements()) {
      expect(stmt).not.toMatch(/datetime\('now'\)/);
      expect(columnsOf(stmt)).not.toContain("created_at");
      expect(columnsOf(stmt)).not.toContain("updated_at");
    }
  });

  // Case 8.
  it("gives both RFQs a source_type that is a member of QUOTE_SOURCE_TYPES", () => {
    for (const stmt of quoteInsertStatements()) {
      const columns = columnsOf(stmt);
      const values = firstValuesTupleOf(stmt);
      expect(values.length).toBe(columns.length);
      const sourceType = values[columns.indexOf("source_type")].replace(
        /^'|'$/g,
        "",
      );
      expect(QUOTE_SOURCE_TYPES as readonly string[]).toContain(sourceType);
    }
  });

  // Case 10.
  it("targets the seeded vendor at BOTH the project-linked and orphan RFQs", () => {
    // Load-bearing for [§8.A#2]: getManufacturerRfqById filters only on
    // (quote_request_id, manufacturer_id) with no status predicate, so without
    // the orphan tuple the upload route 404s at the vendor-match gate and the
    // no_project 422 path is never reached.
    const start = seedSql.indexOf("INSERT INTO quote_request_manufacturers");
    expect(start, "seed has no quote_request_manufacturers INSERT").toBeGreaterThan(-1);
    const end = seedSql.indexOf(";", start);
    const stmt = seedSql.slice(start, end + 1);

    for (const rfq of [FIXTURE.rfqId, FIXTURE.orphanRfqId]) {
      expect(stmt).toContain(
        `('${rfq}', ${FIXTURE.targetedManufacturerId}, 'sent', unixepoch())`,
      );
    }
    // The non-targeted vendor must stay untargeted, or the §8.A#5 cross-vendor
    // 404 negative silently becomes a 2xx.
    expect(stmt).not.toContain(String(FIXTURE.nonTargetManufacturerId));
  });

  // Case 11.
  it("widens every cleanup scope naming rfqId to also name orphanRfqId", () => {
    const scopes = [
      ...cleanupSql.matchAll(new RegExp(`[^\\n]*'${FIXTURE.rfqId}'[^\\n]*`, "g")),
    ].map((m) => m[0]);
    expect(scopes.length).toBeGreaterThan(0);
    for (const scope of scopes) {
      expect(
        scope,
        `cleanup scope mentions rfqId but not orphanRfqId: ${scope}`,
      ).toContain(FIXTURE.orphanRfqId);
    }
    // …and the orphan RFQ row itself is removed, or a re-run hits PRIMARY KEY.
    expect(cleanupSql).toMatch(
      new RegExp(
        `DELETE FROM quote_requests\\s+WHERE id IN \\('${FIXTURE.rfqId}', '${FIXTURE.orphanRfqId}'\\)`,
      ),
    );
  });
});

describe("seed-ebatt-333: printed export block", () => {
  /** Every `export <NAME>` the seed prints, from comment-stripped source. */
  function printedExports(): string[] {
    return [...strippedSource.matchAll(/console\.log\(\s*`export (\w+)=/g)]
      .map((m) => m[1])
      .sort();
  }

  // Cases 6 and 12.
  it("prints the EBATT_33*_ names and no E2E_ name at all", () => {
    expect(printedExports()).toEqual([
      "EBATT_333_MFR_COOKIE",
      "EBATT_333_NONTARGET_MFR_COOKIE",
      "EBATT_333_OWNER_COOKIE",
      "EBATT_333_PROJECT_ID",
      "EBATT_333_RFQ_ID",
      "EBATT_334_MFR_COOKIE",
      "EBATT_334_ORPHAN_RFQ_ID",
      "EBATT_334_OWNER_COOKIE",
      "EBATT_334_PROJECT_ID",
      "EBATT_334_RFQ_ID",
    ]);
  });

  it("emits no line that `grep '^export E2E_'` could forward to $GITHUB_ENV", () => {
    // Asserted on comment-stripped source: the seed's own comment explains why
    // these names are absent, so it necessarily names them.
    expect(strippedSource).not.toMatch(/^export E2E_/m);
    expect(strippedSource).not.toContain("export E2E_");
    for (const forbidden of [
      "E2E_RFQ_ID",
      "E2E_MFR_SESSION",
      "E2E_NONTARGET_MFR_SESSION",
      "E2E_ORPHAN_RFQ_ID",
    ]) {
      expect(
        strippedSource,
        `${forbidden} must not be exported`,
      ).not.toContain(forbidden);
    }
  });

  it("exports the orphan id the ebatt-334 probe reads", () => {
    expect(strippedSource).toContain("export EBATT_334_ORPHAN_RFQ_ID");
    expect(FIXTURE.orphanRfqId).not.toBe(FIXTURE.rfqId);
    expect(FIXTURE.orphanRfqId).toMatch(/^333e0000-/);
  });
});
