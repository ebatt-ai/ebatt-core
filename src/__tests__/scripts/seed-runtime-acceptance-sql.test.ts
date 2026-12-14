/**
 * EBATT-357 Sprint 2 (row 20) — SQL-shape guard for the shared
 * runtime-acceptance seed, `scripts/seed-runtime-acceptance-e2e.ts`.
 *
 * Why row 20 was red: `e2e/ebatt-334-vendor-docs.runtime.spec.ts` `[§8.A#3]`
 * GETs `/api/v1/quotes?projectId=<E2E_PROJECT_ID>` and expects
 * `result.quotes.length > 0`. The product query is correct and unit-covered
 * (`src/__tests__/quotes-project-column.test.ts`); the seed simply never
 * inserted a `quote_requests` row, so the assertion queried a correctly
 * filtered but genuinely empty set. Sprint 2 seeds that row. This file turns
 * the three ways that seed can silently break into standing assertions:
 *
 *   1. FK ordering — cleanup deletes child-first, the seed inserts
 *      parent-first. They run in OPPOSITE directions; inverting either breaks
 *      the whole seed step, not just row 20.
 *   2. STRICT typing — `quote_requests` is STRICT since migration 0072, with
 *      `created_at`/`updated_at` as INTEGER. `datetime('now')` returns TEXT and
 *      fails STRICT, yet the neighbouring (non-STRICT) INSERTs in the same
 *      template literal legitimately use it, so the wrong idiom is one
 *      copy-paste away.
 *   3. No-collateral exports (spec §7.2 / RA-5) — emitting `E2E_RFQ_ID`,
 *      `E2E_MFR_SESSION` or `E2E_ORPHAN_RFQ_ID` would un-skip ebatt-334's
 *      `[§8.A#1]`/`[§8.A#2]` against a vendor-upload path this spec does not
 *      fix, converting two skipped rows into two failing ones.
 *
 * Static / pure-string only: this test calls the exported builders and reads
 * source text. It never touches D1, wrangler or the network. Importing the
 * seed module is safe because of its invoked-directly guard
 * (`scripts/seed-runtime-acceptance-e2e.ts` file foot: `main()` runs only when
 * `process.argv[1]` matches the seed's own filename — under vitest that is the
 * vitest binary). Same convention as the two sibling guards in this directory.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FIXTURE,
  buildSeedSql,
  buildCleanupSql,
} from "../../../scripts/seed-runtime-acceptance-e2e";
import { QUOTE_SOURCE_TYPES } from "@/lib/quotes/schemas";

const SEED_PATH = join(
  process.cwd(),
  "scripts",
  "seed-runtime-acceptance-e2e.ts",
);
const MIGRATION_0072_PATH = join(
  process.cwd(),
  "migrations",
  "0072_quote-requests-source-type-codification.sql",
);
const MIGRATION_0068_PATH = join(
  process.cwd(),
  "migrations",
  "0068_doc-register-doctype-codification.sql",
);
const MIGRATION_0030_PATH = join(
  process.cwd(),
  "migrations",
  "0030_project-code-and-doctype-enum.sql",
);

const seedSql = buildSeedSql(FIXTURE);
const cleanupSql = buildCleanupSql(FIXTURE);

/**
 * The `quote_requests` INSERT, sliced out of the full seed batch. Scoping every
 * assertion to this statement matters: the seed's other INSERTs target
 * non-STRICT tables and legitimately use `datetime('now')`, so a whole-file
 * assertion would be wrong in both directions.
 */
function quoteInsertStatement(): string {
  const start = seedSql.indexOf("INSERT INTO quote_requests");
  expect(start, "seed has no INSERT INTO quote_requests").toBeGreaterThan(-1);
  const end = seedSql.indexOf(";", start);
  expect(end, "quote_requests INSERT is unterminated").toBeGreaterThan(start);
  return seedSql.slice(start, end + 1);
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

/** The parenthesised column list of the quote_requests INSERT. */
function insertColumns(): string[] {
  const stmt = quoteInsertStatement();
  const open = stmt.indexOf("(");
  const close = stmt.indexOf(")", open);
  return splitTopLevel(stmt.slice(open + 1, close));
}

/** The parenthesised VALUES tuple of the quote_requests INSERT. */
function insertValues(): string[] {
  const stmt = quoteInsertStatement();
  const valuesAt = stmt.indexOf("VALUES");
  const open = stmt.indexOf("(", valuesAt);
  const close = stmt.lastIndexOf(")");
  return splitTopLevel(stmt.slice(open + 1, close));
}

/**
 * Comment-stripped source, so prose that merely NAMES a forbidden variable
 * cannot false-match. Three stages, borrowed verbatim from
 * `seed-doc-register-shape.test.ts:59-64` (SQL `--`, block/JSDoc, then TS `//`
 * with a `[^:]` guard so `://` in URLs survives).
 */
function stripComments(source: string): string {
  return source
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

/**
 * Comment-stripped cleanup batch. Ordering and negative assertions MUST read
 * this, not `cleanupSql`: the block's explanatory comments now name both
 * `quote_requests` and `project_contexts`, so a substring search over the raw
 * string measures prose position rather than statement order.
 */
const cleanupStatements = stripComments(cleanupSql);

describe("seed-runtime-acceptance-e2e: quote_requests fixture (EBATT-357 row 20)", () => {
  it("seeds a quote_requests row bound to the fixture owner and project", () => {
    const stmt = quoteInsertStatement();
    // Owner-scoped list query (`WHERE qr.user_id = ?`) — any other owner
    // returns an empty list and row 20 stays red.
    expect(stmt).toContain(`'${FIXTURE.userId}'`);
    expect(stmt).toContain(`'${FIXTURE.projectId}'`);
    expect(stmt).toContain(`'${FIXTURE.quoteRequestId}'`);
  });

  it("uses unixepoch() and never datetime('now') in the STRICT quote_requests INSERT", () => {
    const stmt = quoteInsertStatement();
    expect(stmt).toMatch(/unixepoch\(\)/);
    expect(stmt).not.toMatch(/datetime\('now'\)/);
    // The seed as a whole still uses datetime('now') for the non-STRICT tables;
    // this assertion is deliberately scoped to the quote statement only.
    expect(seedSql).toMatch(/datetime\('now'\)/);
  });

  it("cleans up quote_requests before project_contexts (child-first)", () => {
    // Anchored on the DELETE keyword and read from the comment-stripped batch.
    // EBATT-401's explanatory comment names both tables, so the previous bare
    // `indexOf("quote_requests")` / `indexOf("project_contexts")` form would
    // measure where the prose sits rather than where the statements sit.
    // "DELETE FROM quote_requests" cannot match inside
    // "DELETE FROM quote_request_manufacturers" (singular `request`).
    const quoteAt = cleanupStatements.indexOf("DELETE FROM quote_requests");
    const projectAt = cleanupStatements.indexOf("DELETE FROM project_contexts");
    expect(quoteAt).toBeGreaterThan(-1);
    expect(projectAt).toBeGreaterThan(-1);
    expect(quoteAt).toBeLessThan(projectAt);
  });

  it("names only columns that exist in migration 0072's quote_requests table", () => {
    const migration = readFileSync(MIGRATION_0072_PATH, "utf-8");
    // 0072 creates `quote_requests_new` and RENAMEs it to `quote_requests`
    // (line 96) — a regex for `CREATE TABLE quote_requests (` finds nothing.
    const start = migration.indexOf("CREATE TABLE quote_requests_new (");
    expect(start, "0072 no longer declares quote_requests_new").toBeGreaterThan(
      -1,
    );
    const end = migration.indexOf(") STRICT;", start);
    expect(end).toBeGreaterThan(start);
    const block = migration.slice(start, end);

    // A column definition is `<identifier> <TYPE>` at line start; CHECK
    // continuation lines have no type token and are skipped.
    const declared = new Set(
      block
        .split("\n")
        .map((line) =>
          /^\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+(TEXT|INTEGER|REAL|BLOB|ANY)\b/.exec(
            line,
          ),
        )
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => m[1]),
    );
    expect(declared.size).toBeGreaterThan(10);

    const columns = insertColumns();
    expect(columns.length).toBe(11);
    for (const column of columns) {
      expect(
        declared.has(column),
        `column '${column}' is not declared in migration 0072`,
      ).toBe(true);
    }
  });

  it("gives the quote a 339e… id distinct from every other fixture id", () => {
    expect(FIXTURE.quoteRequestId).toMatch(/^339e0000-/);
    const ids = [
      FIXTURE.userId,
      FIXTURE.sessionId,
      FIXTURE.projectId,
      FIXTURE.quoteRequestId,
      // EBATT-345 added four more ids to the same 339e… namespace. Listing them
      // here keeps the Set-size assertion actually exhaustive — a duplicate id
      // would otherwise silently overwrite a fixture row via PRIMARY KEY.
      FIXTURE.nonOwnerUserId,
      FIXTURE.nonOwnerSessionId,
      FIXTURE.docId,
      FIXTURE.docVersionId,
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("seeds a source_type that is a member of QUOTE_SOURCE_TYPES", () => {
    const columns = insertColumns();
    const values = insertValues();
    expect(values.length).toBe(columns.length);
    const sourceType = values[columns.indexOf("source_type")].replace(
      /^'|'$/g,
      "",
    );
    expect(QUOTE_SOURCE_TYPES as readonly string[]).toContain(sourceType);
  });

  it("exports E2E_QUOTE_REQUEST_ID and none of the collateral guard vars (spec §7.2)", () => {
    const source = stripComments(readFileSync(SEED_PATH, "utf-8"));
    expect(source).toContain("export E2E_QUOTE_REQUEST_ID");
    // Each of these is a `test.skip` guard for an ebatt-334 case this spec does
    // not fix; exporting one converts a skipped row into a failing one (RA-5).
    for (const forbidden of [
      "E2E_RFQ_ID",
      "E2E_MFR_SESSION",
      "E2E_ORPHAN_RFQ_ID",
    ]) {
      expect(source, `${forbidden} must not be exported`).not.toContain(
        forbidden,
      );
    }
  });
});

/**
 * EBATT-345 — the ebatt-332 fixtures (non-owner principal + FLOOR document + its
 * local R2 object).
 *
 * Everything asserted below is silent-failure-shaped: if any of it drifts,
 * nothing throws. The seed still exits 0, the CI job (continue-on-error) still
 * goes green, and the only symptom is `e2e/ebatt-332-package-unification.
 * runtime.spec.ts` returning 404/500 three files away. These are static string
 * assertions over the emitted SQL — no D1, no wrangler, no network — bought for
 * the same price as the guards above.
 */

/**
 * The INSERT statement containing `needle`, sliced out of the seed batch.
 *
 * Deliberately not `indexOf("INSERT INTO users")`: the seed now emits THREE
 * `users` INSERTs (owner, non-owner, and the reserved `anonymous` principal)
 * and a first-match helper would silently assert against the wrong one.
 */
function statementContaining(needle: string): string {
  const at = seedSql.indexOf(needle);
  expect(at, `seed contains no statement mentioning ${needle}`).toBeGreaterThan(
    -1,
  );
  const start = seedSql.lastIndexOf("INSERT INTO", at);
  expect(start, `${needle} is not inside an INSERT`).toBeGreaterThan(-1);
  const end = seedSql.indexOf(";", at);
  expect(end, `the INSERT holding ${needle} is unterminated`).toBeGreaterThan(
    start,
  );
  return seedSql.slice(start, end + 1);
}

/** Column list / VALUES tuple of an arbitrary INSERT statement. */
function columnsOf(stmt: string): string[] {
  const open = stmt.indexOf("(");
  const close = stmt.indexOf(")", open);
  return splitTopLevel(stmt.slice(open + 1, close));
}
function valuesOf(stmt: string): string[] {
  const valuesAt = stmt.indexOf("VALUES");
  const open = stmt.indexOf("(", valuesAt);
  const close = stmt.lastIndexOf(")");
  return splitTopLevel(stmt.slice(open + 1, close));
}

/**
 * Column names declared by a `CREATE TABLE <name> (…) STRICT;` block. Same
 * line-shape parser as the migration-0072 test above.
 *
 * It reads the CREATE block ONLY, so columns added by later `ALTER TABLE`
 * migrations (`doc_versions.is_pro` in 0031, `sealed_externally` in 0034) are
 * absent from the returned set. That is conservative, not under-checking: the
 * seed uses none of them, and a future edit that did would fail this test
 * loudly rather than pass silently. Extend the parser at that point.
 */
function declaredColumns(path: string, createStmt: string): Set<string> {
  const migration = readFileSync(path, "utf-8");
  const start = migration.indexOf(createStmt);
  expect(start, `${path} no longer declares ${createStmt}`).toBeGreaterThan(-1);
  const end = migration.indexOf(") STRICT;", start);
  expect(end).toBeGreaterThan(start);
  return new Set(
    migration
      .slice(start, end)
      .split("\n")
      .map((line) =>
        /^\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+(TEXT|INTEGER|REAL|BLOB|ANY)\b/.exec(
          line,
        ),
      )
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => m[1]),
  );
}

describe("seed-runtime-acceptance-e2e: ebatt-332 fixtures (EBATT-345)", () => {
  it("ties doc_versions.r2_key to its own sha256 as objects/<sha256>", () => {
    // The load-bearing invariant. getSingleDocFile reads the row's r2_key
    // VERBATIM; assemblePackageZip RECOMPUTES `objects/${sha256}` from the
    // manifest. One seeded object must satisfy both reads, so any divergence
    // between these two columns breaks exactly one of RA-1 / RA-2 — the most
    // confusing failure this seed can produce.
    const stmt = statementContaining("INSERT INTO doc_versions");
    const columns = columnsOf(stmt);
    const values = valuesOf(stmt);
    expect(values.length).toBe(columns.length);

    const unquote = (v: string): string => v.replace(/^'|'$/g, "");
    const sha256 = unquote(values[columns.indexOf("sha256")]);
    const r2Key = unquote(values[columns.indexOf("r2_key")]);

    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r2Key).toBe(`objects/${sha256}`);
  });

  it("pins doc_versions.rev_number to 1 and lets doc_register.current_rev default", () => {
    // getDocFilesForPackage JOINs `dv.rev_number = dr.current_rev`
    // (src/lib/packages/assembler.ts). current_rev DEFAULTs to 1 (migration
    // 0068), so the version row must be rev 1 and the register INSERT must not
    // set current_rev to anything else. A mismatch returns zero rows and fails
    // RA-1, RA-2 and RA-4 together, with no error anywhere.
    const version = statementContaining("INSERT INTO doc_versions");
    const versionColumns = columnsOf(version);
    const versionValues = valuesOf(version);
    expect(versionValues[versionColumns.indexOf("rev_number")]).toBe("1");

    const register = statementContaining("INSERT INTO doc_register");
    expect(columnsOf(register)).not.toContain("current_rev");
  });

  it("passes file_size_bytes as an unquoted integer literal (STRICT)", () => {
    const stmt = statementContaining("INSERT INTO doc_versions");
    const columns = columnsOf(stmt);
    const values = valuesOf(stmt);
    const size = values[columns.indexOf("file_size_bytes")];
    expect(size).toMatch(/^\d+$/);
    expect(Number(size)).toBeGreaterThan(0);
  });

  it("never uses datetime('now') in the two STRICT document INSERTs", () => {
    // Both tables are STRICT with INTEGER created_at; datetime('now') returns
    // TEXT and fails the insert. The idiom is legitimate — and present — in the
    // neighbouring non-STRICT INSERTs, so it is one copy-paste away.
    for (const table of ["doc_register", "doc_versions"]) {
      const stmt = statementContaining(`INSERT INTO ${table}`);
      expect(stmt, `${table} is STRICT`).not.toMatch(/datetime\('now'\)/);
      expect(stmt, `${table}.created_at must take its default`).not.toContain(
        "created_at",
      );
    }
  });

  it("names only columns declared by migrations 0068 / 0030", () => {
    const registerColumns = columnsOf(
      statementContaining("INSERT INTO doc_register"),
    );
    const registerDeclared = declaredColumns(
      MIGRATION_0068_PATH,
      "CREATE TABLE doc_register_new (",
    );
    expect(registerDeclared.size).toBeGreaterThan(10);
    for (const column of registerColumns) {
      expect(
        registerDeclared.has(column),
        `doc_register column '${column}' is not declared in migration 0068`,
      ).toBe(true);
    }

    const versionColumns = columnsOf(
      statementContaining("INSERT INTO doc_versions"),
    );
    const versionDeclared = declaredColumns(
      MIGRATION_0030_PATH,
      "CREATE TABLE doc_versions_v2 (",
    );
    expect(versionDeclared.size).toBeGreaterThan(10);
    for (const column of versionColumns) {
      expect(
        versionDeclared.has(column),
        `doc_versions column '${column}' is not declared in migration 0030`,
      ).toBe(true);
    }
  });

  it("seeds the document into the fixture project, owned by the fixture owner", () => {
    const register = statementContaining("INSERT INTO doc_register");
    expect(register).toContain(`'${FIXTURE.docId}'`);
    expect(register).toContain(`'${FIXTURE.projectId}'`);
    expect(register).toContain(`'${FIXTURE.userId}'`);
    // FLOOR is what makes RA-4's ?category=FLOOR resolve to a 2xx rather than
    // the route's "no documents for category" 404.
    expect(register).toContain("'FLOOR'");
    // Migration 0068 removed the doc_type CHECK; re-introducing one here also
    // trips seed-doc-register-shape.test.ts.
    expect(register).not.toMatch(/CHECK\s*\(\s*doc_type\s+IN/i);

    expect(FIXTURE.docId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("seeds a same-tenant NON-OWNER principal distinct from the owner", () => {
    // RA-3 asserts 403, not 401. 401 would only prove the cookie was rejected;
    // 403 requires a session that authenticates and then fails the ownership
    // predicate — so the row must be valid, in the same tenant, and NOT the
    // owner.
    const user = statementContaining(`'${FIXTURE.nonOwnerUserId}'`);
    expect(user).toMatch(/^INSERT INTO users/);
    expect(user).toContain(`'${FIXTURE.tenantId}'`);

    const session = statementContaining(`'${FIXTURE.nonOwnerSessionId}'`);
    expect(session).toMatch(/^INSERT INTO user_sessions/);
    expect(session).toContain(`'${FIXTURE.nonOwnerUserId}'`);
    expect(session).toContain(`'${FIXTURE.tenantId}'`);
    expect(session).toContain("2099-01-01");

    expect(FIXTURE.nonOwnerUserId).not.toBe(FIXTURE.userId);
    expect(FIXTURE.nonOwnerSessionId).not.toBe(FIXTURE.sessionId);
  });

  it("cleans up revision_events → doc_versions → doc_register → project_contexts (child-first)", () => {
    // revision_events references all three of project_contexts(id),
    // doc_register(id) and doc_versions(id) (migrations/0030…:158-160) and
    // nothing references it, so it must be deleted before any of them.
    const eventsAt = cleanupSql.indexOf("DELETE FROM revision_events");
    const versionsAt = cleanupSql.indexOf("DELETE FROM doc_versions");
    const registerAt = cleanupSql.indexOf("DELETE FROM doc_register");
    const projectAt = cleanupSql.indexOf("DELETE FROM project_contexts");
    expect(eventsAt).toBeGreaterThan(-1);
    expect(versionsAt).toBeGreaterThan(eventsAt);
    expect(registerAt).toBeGreaterThan(versionsAt);
    expect(projectAt).toBeGreaterThan(registerAt);
  });

  it("deletes documents by project scope, not by fixture id", () => {
    // Other §8.A gates in this job write doc_register rows — and the
    // revision_events rows that reference them (src/lib/doc-register/
    // save.ts:205,267) — into this same project under RANDOM uuids. An id-only
    // delete cannot reach them, and the orphans then fail the project_contexts
    // DELETE on FK — the failure that took the whole Playwright suite dark in
    // EBATT-357 Sprint 3.
    //
    // Matched with \s+ rather than a literal run of spaces: the column
    // alignment of this block is cosmetic, so adding a table to it must not
    // break these guards, and a whitespace-exact negative would under-check
    // (a re-aligned id-only reversion would slip past `not.toContain`).
    expect(cleanupSql).toMatch(
      new RegExp(
        `DELETE FROM revision_events\\s+WHERE project_id = '${FIXTURE.projectId}'`,
      ),
    );
    expect(cleanupSql).toMatch(
      new RegExp(
        `DELETE FROM doc_register\\s+WHERE project_id = '${FIXTURE.projectId}'`,
      ),
    );
    expect(cleanupSql).not.toMatch(/DELETE FROM doc_register\s+WHERE id =/);
    expect(cleanupSql).not.toMatch(/DELETE FROM revision_events\s+WHERE id =/);
    expect(cleanupSql).toContain("PRAGMA defer_foreign_keys = TRUE");
    // Both new principals must be cleared, or a re-run hits PRIMARY KEY.
    expect(cleanupSql).toContain(`'${FIXTURE.nonOwnerSessionId}'`);
    expect(cleanupSql).toContain(`'${FIXTURE.nonOwnerUserId}'`);
  });

  it("deletes rfq_schedule_documents link rows scoped to the fixture project's doc_register rows", () => {
    // EBATT-343 — rfq_schedule_documents.doc_id is NOT NULL REFERENCES
    // doc_register(id) (migrations/0071_rfq-schedule-documents.sql:13). Its sole
    // writer, src/lib/quotes/schedule-queries.ts:96, becomes reachable inside
    // this fixture project once the ebatt-333 tech-schedule round-trip is folded
    // onto it; from then on a leftover link row aborts the cleanup batch at
    // COMMIT on the doc_register delete. defer_foreign_keys defers enforcement,
    // it does not resolve a dangling reference.
    //
    // \s+ rather than a literal run of spaces, matching the sibling assertion
    // above: the column alignment of this block is cosmetic.
    expect(cleanupSql).toMatch(
      new RegExp(
        `DELETE FROM rfq_schedule_documents\\s+WHERE doc_id IN \\(SELECT id FROM doc_register WHERE project_id = '${FIXTURE.projectId}'\\)`,
      ),
    );
  });

  it("clears rfq_schedule_documents link rows before deleting their doc_register parents", () => {
    const linkAt = cleanupSql.indexOf("DELETE FROM rfq_schedule_documents");
    const registerAt = cleanupSql.indexOf("DELETE FROM doc_register");
    expect(linkAt).toBeGreaterThan(-1);
    expect(registerAt).toBeGreaterThan(-1);
    // `registerAt` is not confused by the link-row statement's subquery: that
    // reads `SELECT id FROM doc_register`, which does not contain the searched
    // substring `DELETE FROM doc_register`.
    expect(linkAt).toBeLessThan(registerAt);
  });

  it("scopes the rfq_schedule_documents delete to the fixture project", () => {
    // A blanket delete would wipe link rows belonging to unrelated projects
    // sharing the local D1 file. The statement must carry the project id and
    // must never degrade to an unscoped or always-true form.
    expect(cleanupSql).toContain(FIXTURE.projectId);
    expect(cleanupSql).not.toMatch(/DELETE FROM rfq_schedule_documents\s*;/);
    expect(cleanupSql).not.toMatch(
      /DELETE FROM rfq_schedule_documents\s+WHERE 1\s*=\s*1/,
    );
    expect(cleanupSql).not.toMatch(
      /DELETE FROM rfq_schedule_documents\s+WHERE id =/,
    );
  });

  it("keeps deleting doc_versions before doc_register after the EBATT-343 insertion", () => {
    // Re-asserted here so that a reorder which satisfies the
    // rfq_schedule_documents → doc_register ordering above by moving
    // doc_register upward — past doc_versions — cannot pass silently.
    const versionsAt = cleanupSql.indexOf("DELETE FROM doc_versions");
    const registerAt = cleanupSql.indexOf("DELETE FROM doc_register");
    expect(versionsAt).toBeGreaterThan(-1);
    expect(registerAt).toBeGreaterThan(versionsAt);
  });

  it("prints six export E2E_ lines, including the two ebatt-332 vars", () => {
    // The workflow forwards these with `grep '^export E2E_' … >> $GITHUB_ENV`,
    // so an export the seed does not print is a runtime case that self-skips.
    const source = readFileSync(SEED_PATH, "utf-8");
    const printed = [...source.matchAll(/console\.log\(`export (E2E_\w+)=/g)]
      .map((m) => m[1])
      .sort();
    expect(printed).toEqual([
      "E2E_DOC_ID",
      "E2E_NONOWNER_SESSION",
      "E2E_OWNER_SESSION",
      "E2E_PROJECT_ID",
      "E2E_QUOTE_REQUEST_ID",
      "E2E_SESSION_COOKIE",
    ]);
  });
});

describe("seed-runtime-acceptance-e2e: project-scoped quote_requests cleanup (EBATT-401)", () => {
  it("deletes quote_requests by project scope as well as by fixture id", () => {
    expect(cleanupStatements).toMatch(
      new RegExp(
        `DELETE FROM quote_requests\\s+WHERE project_id = '${FIXTURE.projectId}' OR id = '${FIXTURE.quoteRequestId}'`,
      ),
    );
  });

  it("never reverts to the id-only delete", () => {
    // The reverted form: WHERE id = … with no project predicate. The broadened
    // statement contains "OR id = …", which this regex cannot match because it
    // requires `id` to be the FIRST predicate after WHERE.
    expect(cleanupStatements).not.toMatch(
      /DELETE FROM quote_requests\s+WHERE id =/,
    );
  });

  it("clears quote_request_manufacturers before deleting their RFQ parents", () => {
    const childAt = cleanupStatements.indexOf(
      "DELETE FROM quote_request_manufacturers",
    );
    const parentAt = cleanupStatements.indexOf("DELETE FROM quote_requests");
    expect(childAt).toBeGreaterThan(-1);
    expect(parentAt).toBeGreaterThan(childAt);
  });

  it("scopes the child delete to exactly the RFQs the parent delete removes", () => {
    expect(cleanupStatements).toMatch(
      new RegExp(
        `DELETE FROM quote_request_manufacturers\\s+WHERE quote_request_id IN \\(SELECT id FROM quote_requests WHERE project_id = '${FIXTURE.projectId}' OR id = '${FIXTURE.quoteRequestId}'\\)`,
      ),
    );
    // A blanket or always-true form would wipe targeting rows for unrelated
    // projects sharing the local D1 file — including the ebatt-333 seed's
    // orphan RFQ, whose targeting row is the difference between a 404 and the
    // 422 that spec's [§8.A#2] asserts.
    expect(cleanupStatements).not.toMatch(
      /DELETE FROM quote_request_manufacturers\s*;/,
    );
    expect(cleanupStatements).not.toMatch(
      /DELETE FROM quote_request_manufacturers\s+WHERE 1\s*=\s*1/,
    );
  });

  it("clears rfq_invitations before deleting their RFQ parents", () => {
    // EBATT-659 added the fourth FK child (migration 0087). Its FK is NO ACTION
    // (amendment A6), so a surviving invitation row strands the parent delete at
    // COMMIT. The child delete repeats the parent predicate verbatim.
    const childAt = cleanupStatements.indexOf("DELETE FROM rfq_invitations");
    const parentAt = cleanupStatements.indexOf("DELETE FROM quote_requests");
    expect(childAt).toBeGreaterThan(-1);
    expect(parentAt).toBeGreaterThan(childAt);
    expect(cleanupStatements).toMatch(
      new RegExp(
        `DELETE FROM rfq_invitations\\s+WHERE rfq_id IN \\(SELECT id FROM quote_requests WHERE project_id = '${FIXTURE.projectId}' OR id = '${FIXTURE.quoteRequestId}'\\)`,
      ),
    );
  });

  it("clears quote_lines then quotes before deleting their RFQ and project parents", () => {
    // EBATT-664 added the fifth FK child (migration 0088: quotes.rfq_id) and a
    // second parent link (quotes.project_id -> project_contexts, 0088:32). Both
    // FKs are NO ACTION (amendment A2), so the deletes must run child-first or
    // the batch aborts at COMMIT once a quote row exists.
    const linesAt = cleanupStatements.indexOf("DELETE FROM quote_lines");
    const quotesAt = cleanupStatements.indexOf("DELETE FROM quotes");
    const rfqAt = cleanupStatements.indexOf("DELETE FROM quote_requests");
    const projectAt = cleanupStatements.indexOf("DELETE FROM project_contexts");
    expect(linesAt).toBeGreaterThan(-1);
    expect(quotesAt).toBeGreaterThan(linesAt);
    expect(rfqAt).toBeGreaterThan(quotesAt);
    expect(projectAt).toBeGreaterThan(rfqAt);
    // The scope repeats the parent RFQ predicate and adds the fixture project:
    // a quote may reference either parent, and a blanket delete would wipe
    // quotes for unrelated projects sharing the local D1 file.
    expect(cleanupStatements).toMatch(
      new RegExp(
        `DELETE FROM quote_lines\\s+WHERE quote_id IN \\(SELECT id FROM quotes WHERE rfq_id IN \\(SELECT id FROM quote_requests WHERE project_id = '${FIXTURE.projectId}' OR id = '${FIXTURE.quoteRequestId}'\\) OR project_id = '${FIXTURE.projectId}'\\)`,
      ),
    );
    expect(cleanupStatements).toMatch(
      new RegExp(
        `DELETE FROM quotes\\s+WHERE rfq_id IN \\(SELECT id FROM quote_requests WHERE project_id = '${FIXTURE.projectId}' OR id = '${FIXTURE.quoteRequestId}'\\) OR project_id = '${FIXTURE.projectId}'`,
      ),
    );
    expect(cleanupStatements).not.toMatch(/DELETE FROM quote_lines\s*;/);
    expect(cleanupStatements).not.toMatch(/DELETE FROM quotes\s*;/);
  });

  it("still knows every committed FK child of quote_requests", () => {
    // A sixth child added by a future migration silently re-opens the abort
    // this spec closes: the new table's rows would survive the cleanup and
    // strand the parent delete. Failing here forces that author to revisit
    // buildCleanupSql. The six known children and their disposition are in
    // the seed's EBATT-401/EBATT-659/EBATT-664/EBATT-894 comment; keep the two in sync.
    const dir = join(process.cwd(), "migrations");
    const hits = readdirSync(dir)
      .filter((f) => f.endsWith(".sql"))
      .flatMap((f) =>
        readFileSync(join(dir, f), "utf-8").match(
          /REFERENCES quote_requests\(id\)/g,
        ) ?? [],
      );
    // 0135 re-declares three of these children when it restores production's keys; no new child (#2456).
    expect(hits.length).toBe(9);
  });
});

describe("seed-runtime-acceptance-e2e: transmittal cleanup + portal manufacturer (EBATT-506)", () => {
  const scope = `(SELECT id FROM transmittals WHERE project_id IN ('${FIXTURE.projectId}', '${FIXTURE.workflowProjectId}'))`;
  const TRANSMITTAL_TABLES = [
    "transmittal_acks",
    "transmittal_recipients",
    "transmittal_items",
    "transmittals",
  ] as const;

  it("S1: deletes acks, recipients, items, transmittals child-first, all before doc_versions and project_workflows", () => {
    const at = TRANSMITTAL_TABLES.map((t) => cleanupStatements.indexOf(`DELETE FROM ${t} `));
    for (const idx of at) expect(idx).toBeGreaterThan(-1);
    expect(at[1]).toBeGreaterThan(at[0]);
    expect(at[2]).toBeGreaterThan(at[1]);
    expect(at[3]).toBeGreaterThan(at[2]);
    expect(cleanupStatements.indexOf("DELETE FROM doc_versions")).toBeGreaterThan(at[3]);
    expect(cleanupStatements.indexOf("DELETE FROM project_workflows")).toBeGreaterThan(at[3]);
    // 0106: transmittals.project_id references project_contexts, so they must go first (EBATT-781 Sprint 4).
    expect(cleanupStatements.indexOf("DELETE FROM project_contexts")).toBeGreaterThan(at[3]);
  });

  it("S2: scopes all four deletes to the fixture's comms projects in both namespaces, never blanket", () => {
    expect(cleanupStatements).toContain(
      `DELETE FROM transmittal_acks       WHERE recipient_id IN (SELECT id FROM transmittal_recipients WHERE transmittal_id IN ${scope});`,
    );
    expect(cleanupStatements).toContain(
      `DELETE FROM transmittal_recipients WHERE transmittal_id IN ${scope};`,
    );
    expect(cleanupStatements).toContain(
      `DELETE FROM transmittal_items      WHERE transmittal_id IN ${scope};`,
    );
    expect(cleanupStatements).toContain(
      `DELETE FROM transmittals           WHERE project_id IN ('${FIXTURE.projectId}', '${FIXTURE.workflowProjectId}');`,
    );
    for (const t of TRANSMITTAL_TABLES) {
      expect(cleanupStatements).not.toMatch(new RegExp(`DELETE FROM ${t}\\s*;`));
      expect(cleanupStatements).not.toMatch(new RegExp(`DELETE FROM ${t}\\s+WHERE 1\\s*=\\s*1`));
    }
  });

  it("S3: still knows every committed FK child of transmittals", () => {
    // A new child table added by a future migration would survive the cleanup
    // and strand the transmittals delete at COMMIT. Failing here forces that
    // author to revisit buildCleanupSql's EBATT-506 deletes.
    const dir = join(process.cwd(), "migrations");
    const count = (pattern: RegExp): number =>
      readdirSync(dir)
        .filter((f) => f.endsWith(".sql"))
        .flatMap((f) => readFileSync(join(dir, f), "utf-8").match(pattern) ?? []).length;
    // 0110 re-declares the five existing children behind a zero-row rebuild; no new child table (EBATT-795).
    expect(count(/REFERENCES transmittals\(id\)/g)).toBe(4);
    expect(count(/REFERENCES transmittal_recipients\(id\)/g)).toBe(2);
  });

  it("S4: inserts the portal manufacturer with OR IGNORE and an unquoted integer id", () => {
    expect(stripComments(seedSql)).toMatch(
      new RegExp(
        `INSERT OR IGNORE INTO manufacturers \\(id, name, country\\)\\s+VALUES \\(${FIXTURE.transmittalManufacturerId}, '${FIXTURE.transmittalManufacturerName}', 'XX'\\);`,
      ),
    );
  });

  it("S5: uses a manufacturer id that passes the Sprint 4 PORTAL shape rule", () => {
    expect(Number.isSafeInteger(FIXTURE.transmittalManufacturerId)).toBe(true);
    expect(String(FIXTURE.transmittalManufacturerId)).toMatch(/^[1-9][0-9]*$/);
  });

  it("S6: the comms fixture ids are the two seeded projects (EBATT-781 Sprint 3)", () => {
    // Holds before and after Sprint 4 swaps the two values, so that swap needs no edit here.
    expect(new Set([FIXTURE.commsProjectId, FIXTURE.commsRefusedProjectId])).toEqual(
      new Set([FIXTURE.projectId, FIXTURE.workflowProjectId]),
    );
    expect(FIXTURE.commsProjectId).not.toBe(FIXTURE.commsRefusedProjectId);
  });
});

describe("seed-runtime-acceptance-e2e: RFI cleanup (EBATT-514)", () => {
  const both = `IN ('${FIXTURE.projectId}', '${FIXTURE.workflowProjectId}')`;
  const threadPred = `project_id = '${FIXTURE.workflowProjectId}' OR (project_id = '${FIXTURE.projectId}' AND thread_type = 'RFI')`;
  const threadScope = `(SELECT id FROM threads WHERE ${threadPred})`;
  const rfiScope = `(SELECT id FROM rfis WHERE project_id ${both})`;
  const RFI_TABLES = [
    "rfi_responses",
    "rfi_links",
    "rfis",
    "message_attachments",
    "messages",
    "threads",
  ] as const;

  it("S1: deletes the six RFI tables child-first, after transmittals and before doc_versions and project_workflows", () => {
    // Trailing space: `messages ` must not match `message_attachments`, `rfis ` must not match `rfi_links`.
    const at = RFI_TABLES.map((t) => cleanupStatements.indexOf(`DELETE FROM ${t} `));
    for (const idx of at) expect(idx).toBeGreaterThan(-1);
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeGreaterThan(at[i - 1]);
    expect(at[0]).toBeGreaterThan(cleanupStatements.indexOf("DELETE FROM transmittals "));
    expect(cleanupStatements.indexOf("DELETE FROM doc_versions")).toBeGreaterThan(at[5]);
    expect(cleanupStatements.indexOf("DELETE FROM project_workflows")).toBeGreaterThan(at[5]);
    // 0106: rfis.project_id references project_contexts, so rfis must go first (EBATT-781 Sprint 4).
    expect(cleanupStatements.indexOf("DELETE FROM project_contexts")).toBeGreaterThan(at[2]);
  });

  it("S2: scopes all six deletes to the fixture's comms projects in both namespaces, never blanket", () => {
    expect(cleanupStatements).toContain(`DELETE FROM rfi_responses       WHERE rfi_id IN ${rfiScope};`);
    expect(cleanupStatements).toContain(`DELETE FROM rfi_links           WHERE rfi_id IN ${rfiScope};`);
    expect(cleanupStatements).toContain(`DELETE FROM rfis                WHERE project_id ${both};`);
    expect(cleanupStatements).toContain(
      `DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE thread_id IN ${threadScope});`,
    );
    expect(cleanupStatements).toContain(`DELETE FROM messages            WHERE thread_id IN ${threadScope};`);
    expect(cleanupStatements).toContain(`DELETE FROM threads             WHERE ${threadPred};`);
    // A context-project delete without the RFI filter would take that project's non-RFI threads.
    expect(cleanupStatements).not.toContain(`DELETE FROM threads             WHERE project_id = '${FIXTURE.projectId}';`);
    for (const t of RFI_TABLES) {
      expect(cleanupStatements).not.toMatch(new RegExp(`DELETE FROM ${t}\\s*;`));
      expect(cleanupStatements).not.toMatch(new RegExp(`DELETE FROM ${t}\\s+WHERE 1\\s*=\\s*1`));
    }
  });

  it("S3: still knows every committed FK child of rfis and messages", () => {
    // A new child table added by a future migration would survive the cleanup
    // and strand the rfis / messages delete at COMMIT. Failing here forces that
    // author to revisit buildCleanupSql's EBATT-514 block.
    const dir = join(process.cwd(), "migrations");
    const count = (pattern: RegExp): number =>
      readdirSync(dir)
        .filter((f) => f.endsWith(".sql"))
        .flatMap((f) => readFileSync(join(dir, f), "utf-8").match(pattern) ?? []).length;
    expect(count(/REFERENCES rfis\(id\)/g), "buildCleanupSql EBATT-514 block: new rfis FK child").toBe(4);
    // 0106 re-declares transmittals.cover_message_id; no new child (EBATT-781 Sprint 4).
    // 0110 re-declares rfis and messages children behind a zero-row rebuild; no new child table (EBATT-795).
    // 0135 re-declares message_attachments.message_id; no new child (#2456).
    expect(count(/REFERENCES messages\(id\)/g), "buildCleanupSql EBATT-514 block: new messages FK child").toBe(6);
  });
});

/**
 * EBATT-642 — the reserved signed-out principal.
 *
 * POST /api/v1/hybrid/simulations writes `user_id='anonymous'` for a
 * signed-out caller (route.ts:82), and migration 0024 declares
 * `FOREIGN KEY (user_id) REFERENCES users(id)` (0024_hybrid-simulations.sql:16).
 * On a pristine local/CI D1 the documented operator sequence and
 * `.github/workflows/e2e-runtime-browser.yml` migrate + run this seed before
 * Playwright, so without this row `e2e/ebatt-642-nz-compliance.runtime.spec.ts`
 * 500s on `SQLITE_CONSTRAINT_FOREIGNKEY`. Silent-failure-shaped: the seed still
 * exits 0, and only the browser spec three files away goes red.
 */
describe("seed-runtime-acceptance-e2e: reserved anonymous principal (EBATT-642)", () => {
  it("seeds the users row the signed-out hybrid-simulation FK requires", () => {
    // Matched over the comment-stripped batch because the statement is
    // `INSERT OR IGNORE INTO users`, which `statementContaining` cannot slice
    // (it anchors on a plain `INSERT INTO`).
    expect(stripComments(seedSql)).toMatch(
      /INSERT OR IGNORE INTO users\s+\(id, email, email_verified, email_domain, domain_type,\s+first_name, last_name, account_status, tenant_id, role\)\s+VALUES\s+\('anonymous', 'anonymous@ebatt\.ai', 1, 'ebatt\.ai', 'business',\s+'Anonymous', 'User', 'active', 'ebatt', 'user'\);/,
    );
  });

  it("never deletes the reserved principal in cleanup", () => {
    // Shared reference data, not per-run fixture state: an id-scoped delete
    // would make a re-seed depend on the row being absent, and the next
    // signed-out simulation POST would 500 again.
    expect(cleanupStatements).not.toContain("'anonymous'");
  });
});
