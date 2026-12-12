/**
 * EBATT-BUGFIX-2436 — the two Runtime Acceptance seed cleanups must be safe to
 * re-run after other legs have attached rows to their fixtures (ebatt#2436).
 *
 * Both failures in CI were a `DELETE FROM <parent>` rejected by a child row a
 * different leg created earlier in the same shard:
 *   - the EBATT-455 seed deleted `manufacturers`/`batteries` that RFQ legs
 *     reference through `quote_request_manufacturers`;
 *   - the design-studio seed deleted `project_contexts` that drawing legs
 *     reference through `doc_register`/`doc_versions`/`revision_events`.
 *
 * This suite builds the REAL schema from `migrations/` with
 * `PRAGMA foreign_keys = ON` (via `scripts/lib/local-d1-sqlite.ts`, the same
 * single-transaction runner the local-D1 shims use), then proves each seed's
 * second run with those dependents present. Importing either seed module is
 * safe: `main()` only runs when `process.argv[1]` names the seed itself.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSqlOn, openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import {
  FIXTURE as DATASHEET_FIXTURE,
  buildSeedSql as buildDatasheetSeedSql,
} from "../../../scripts/seed-ebatt-455-datasheet-e2e";
import {
  FIXTURE,
  buildCleanupSql,
  buildSeedSql,
} from "../../../scripts/seed-design-studio-e2e";

const MIGRATIONS_DIR = join(process.cwd(), "migrations");
const DATASHEET_SEED_PATH = join(process.cwd(), "scripts", "seed-ebatt-455-datasheet-e2e.ts");
const CONTROL_PROJECT_ID = "2436e000-0000-4000-8000-000000000001";
const CONTROL_DOC_ID = "2436e000-0000-4000-8000-000000000003";
const FIXTURE_DOC_ID = "2436e000-0000-4000-8000-000000000010";
const FIXTURE_VERSION_ID = "2436e000-0000-4000-8000-000000000011";
const QUOTE_REQUEST_ID = "2436e000-0000-4000-8000-000000000002";
const ZERO_SHA256 = "0".repeat(64);

let tmpRoot: string;
let template: string;

/** Applies every migration in filename order to a template database, then closes it. */
function buildTemplate(file: string): void {
  const db = openSqlite(file);
  try {
    execSqlOn(db, "PRAGMA foreign_keys = ON");
    const files = readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql")).sort();
    expect(files.length).toBeGreaterThan(100);
    for (const name of files) execSqlOn(db, readFileSync(join(MIGRATIONS_DIR, name), "utf8"));
    expect(execSqlOn(db, "PRAGMA foreign_key_check")).toEqual([]);
  } finally {
    db.close();
  }
}

beforeAll(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "ebatt-2436-fk-"));
  template = join(tmpRoot, "template.sqlite");
  buildTemplate(template);
}, 60_000);

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

/** A throwaway copy of the migrated template, so tests never share state. */
function openFresh(label: string): SqliteDb {
  const file = join(tmpRoot, `${label}.sqlite`);
  copyFileSync(template, file);
  return openSqlite(file);
}

function count(db: SqliteDb, sql: string): number {
  const rows = execSqlOn(db, sql);
  return Number(rows[0]?.n ?? 0);
}

function projectRows(db: SqliteDb): number {
  return count(db, `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (
    '${FIXTURE.projectId}', '296e0000-0000-4000-8000-000000000002', '296e0000-0000-4000-8000-000000000003')`);
}

/** One `INSERT` per dependent row a drawing leg could leave on the fixture project. */
function insertFixtureProjectDependents(db: SqliteDb): void {
  execSqlOn(
    db,
    `INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id)
     VALUES ('${FIXTURE_DOC_ID}', '${FIXTURE.projectId}', 'E2E-2436-FK-1', 'FK dependent', 'FLOOR', '${FIXTURE.userId}');
     INSERT INTO doc_versions
       (id, doc_id, rev_number, sha256, r2_key, file_size_bytes, filename, file_type, user_id)
     VALUES ('${FIXTURE_VERSION_ID}', '${FIXTURE_DOC_ID}', 1, '${ZERO_SHA256}', 'r2/fk', 1, 'fk.pdf', 'application/pdf', '${FIXTURE.userId}');
     INSERT INTO revision_events (id, project_id, doc_id, version_id, event_type, actor_id, event_hash)
     VALUES ('2436e000-0000-4000-8000-000000000012', '${FIXTURE.projectId}', '${FIXTURE_DOC_ID}',
             '${FIXTURE_VERSION_ID}', 'DOC_CREATED', '${FIXTURE.userId}', 'h');`,
  );
}

/** A project outside the fixture ids, plus its own doc row: the cleanup must not touch it. */
function insertControlProject(db: SqliteDb): void {
  execSqlOn(
    db,
    `INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, project_code)
     VALUES ('${CONTROL_PROJECT_ID}', 'ebatt', '${FIXTURE.userId}', 'E2E control', 'battery', 'E2E-2436-CTRL');
     INSERT INTO doc_register (id, project_id, doc_number, title, doc_type, user_id)
     VALUES ('${CONTROL_DOC_ID}', '${CONTROL_PROJECT_ID}', 'E2E-2436-CTRL-1', 'Control doc', 'FLOOR', '${FIXTURE.userId}');`,
  );
}

/** Blocks (NO ACTION/RESTRICT) FK closure of `roots`, child-first, from the live schema. */
function blockingClosure(db: SqliteDb, roots: readonly string[]): Set<string> {
  const tables = execSqlOn(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).map((row) => String(row.name));
  const closure = new Set(roots);
  for (let grew = true; grew; ) {
    grew = false;
    for (const child of tables) {
      if (closure.has(child)) continue;
      const edges = execSqlOn(db, `PRAGMA foreign_key_list("${child}")`);
      const blocks = edges.some(
        (edge) =>
          (edge.on_delete === "NO ACTION" || edge.on_delete === "RESTRICT") &&
          closure.has(String(edge.table)),
      );
      if (blocks) {
        closure.add(child);
        grew = true;
      }
    }
  }
  return closure;
}

/** Removes `--`, block and `//` comments; a static assertion must not match prose. */
function stripComments(source: string): string {
  return source
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/gm, "$1");
}

describe("design-studio seed re-run (EBATT-BUGFIX-2436)", () => {
  it("should re-run with another leg's doc rows attached and restore the baseline", () => {
    const db = openFresh("design");
    try {
      execSqlOn(db, buildCleanupSql(FIXTURE));
      execSqlOn(db, buildSeedSql(FIXTURE));
      insertFixtureProjectDependents(db);
      execSqlOn(
        db,
        `UPDATE project_contexts SET selected_candidate_index = 2 WHERE id = '${FIXTURE.projectId}'`,
      );
      insertControlProject(db);

      expect(() => {
        execSqlOn(db, buildCleanupSql(FIXTURE));
        execSqlOn(db, buildSeedSql(FIXTURE));
      }).not.toThrow();

      expect(projectRows(db)).toBe(3);
      expect(count(db, `SELECT COUNT(*) AS n FROM users WHERE id = '${FIXTURE.userId}'`)).toBe(1);
      expect(count(db, `SELECT COUNT(*) AS n FROM user_sessions WHERE id = '${FIXTURE.sessionId}'`)).toBe(1);
      expect(
        count(db, `SELECT COUNT(*) AS n FROM doc_register WHERE project_id = '${FIXTURE.projectId}'`),
      ).toBe(0);
      expect(
        count(db, `SELECT COUNT(*) AS n FROM revision_events WHERE project_id = '${FIXTURE.projectId}'`),
      ).toBe(0);
      const baseline = execSqlOn(
        db,
        `SELECT selected_candidate_index AS i FROM project_contexts WHERE id = '${FIXTURE.projectId}'`,
      )[0];
      expect(baseline?.i).toBeNull();
      expect(count(db, `SELECT COUNT(*) AS n FROM project_contexts WHERE id = '${CONTROL_PROJECT_ID}'`)).toBe(1);
      expect(count(db, `SELECT COUNT(*) AS n FROM doc_register WHERE id = '${CONTROL_DOC_ID}'`)).toBe(1);
      expect(execSqlOn(db, "PRAGMA foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("EBATT-455 datasheet seed re-run (EBATT-BUGFIX-2436)", () => {
  it("should re-run with another leg's RFQ rows attached and keep them", () => {
    const db = openFresh("datasheet");
    try {
      const seedSql = buildDatasheetSeedSql();
      execSqlOn(db, seedSql);
      execSqlOn(
        db,
        `INSERT INTO quote_requests (id, user_id, title, source_type)
         VALUES ('${QUOTE_REQUEST_ID}', '2436e000-0000-4000-8000-000000000004', 'FK dependent', 'manual');
         INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id)
         VALUES ('${QUOTE_REQUEST_ID}', ${DATASHEET_FIXTURE.manufacturerId});`,
      );

      expect(() => execSqlOn(db, seedSql)).not.toThrow();

      const ids = `${DATASHEET_FIXTURE.measured.id}, ${DATASHEET_FIXTURE.synthetic.id}`;
      expect(
        count(db, `SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${DATASHEET_FIXTURE.manufacturerId}`),
      ).toBe(1);
      expect(count(db, `SELECT COUNT(*) AS n FROM batteries WHERE id IN (${ids})`)).toBe(2);
      expect(count(db, `SELECT COUNT(*) AS n FROM discharge_rates WHERE battery_id IN (${ids})`)).toBe(8);
      expect(
        count(
          db,
          `SELECT COUNT(*) AS n FROM quote_request_manufacturers WHERE quote_request_id = '${QUOTE_REQUEST_ID}'`,
        ),
      ).toBe(1);
      expect(execSqlOn(db, "PRAGMA foreign_key_check")).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("should never delete an FK parent from the EBATT-455 seed", () => {
    const source = stripComments(readFileSync(DATASHEET_SEED_PATH, "utf8"));
    expect(source).not.toMatch(/DELETE\s+FROM\s+(manufacturers|batteries|quote_responses)\b/i);
  });
});

describe("design-studio cleanup completeness (EBATT-BUGFIX-2436)", () => {
  it("should delete every table whose FK can block the project_contexts delete", () => {
    const db = openFresh("closure");
    try {
      const closure = blockingClosure(db, ["project_contexts"]);
      const cleanupSql = buildCleanupSql(FIXTURE);
      const deleted = new Set(
        [...cleanupSql.matchAll(/DELETE\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1]),
      );
      expect([...closure].filter((table) => !deleted.has(table))).toEqual([]);
      expect(closure.size).toBeGreaterThan(1);
    } finally {
      db.close();
    }
  });
});
