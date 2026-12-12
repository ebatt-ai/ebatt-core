/**
 * EBATT-705 Sprint 2: src/lib/interviews/gate-queries.ts over real SQLite (SPEC §5 Sprint 2 cases
 * 1–8 plus amendment A2 case 5b). Applies migration 0100 to `:memory:` through the in-test D1
 * adapter from cohort-queries.test.ts, which reports the engine's real `meta.changes`: the
 * current-row guard is an `INSERT … SELECT … WHERE NOT EXISTS` whose blocked-insert vs written
 * distinction only exists on a real engine.
 *
 * Proves: a confirmation is appended once per current version pair and revoked in place (never
 * deleted) under a fixed timestamp that cannot pass on a clock collision; the list is newest first
 * with a rowid tie-break; currentGateConfirmationSql selects exactly the rows
 * isCurrentConfirmation calls current; a malformed items_json reads as "no items".
 * Does NOT prove: the route's auth chain (Sprint 3) or concurrent confirms racing on the guard (the
 * single statement is the guarantee).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  confirmGate, currentGateConfirmationSql, listGateConfirmations, revokeGate,
} from "@/lib/interviews/gate-queries";
import { isCurrentConfirmation } from "@/lib/interviews/gate-rules";
import type { InterviewGateConfirmation } from "@/lib/interviews/types";

type Row = Record<string, unknown>;
type Meta = Record<string, unknown>;

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");

/** The migration by suffix: an A1 renumber is a rename, not an edit to this file. */
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql0100 = migration("interview-capture-core");

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

/**
 * D1Database-shaped adapter (prepare → bind → all/first/run) over node:sqlite. `run` reports the
 * engine's real `changes`, which is how confirmGate tells a blocked INSERT from a written one.
 */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => ((args = bindable(values)), statement),
      all: async () => ({ results: widened.all(...args), success: true, meta: emptyMeta() }),
      first: async () => widened.all(...args)[0] ?? null,
      run: async () => {
        const { changes } = widened.run(...args);
        return { results: [], success: true, meta: emptyMeta(Number(changes)) };
      },
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql0100);
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

/** Seeds a cohort directly so the confirmations' cohort_id foreign key resolves (F5). */
const seedCohort = (id: string, kind = "invited", guideId = "A4"): void => {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${id}', '${kind}', '${guideId}', 'Seeded ${id}', 'u-operator-1');
  `);
};

const rowById = async (id: string): Promise<Row | null> =>
  d1
    .prepare("SELECT id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by, confirmed_at, revoked_at, revoked_by, revoke_reason FROM interview_gate_confirmations WHERE id = ?")
    .bind(id)
    .first<Row>();

const countRows = async (cohortId: string): Promise<number> => {
  const row = await d1
    .prepare("SELECT COUNT(*) AS n FROM interview_gate_confirmations WHERE cohort_id = ?")
    .bind(cohortId)
    .first<{ n: number }>();
  return Number(row?.n ?? -1);
};

const input = (cohortId: string) => ({
  cohortId,
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  itemIds: ["G-1", "G-2", "G-3", "G-4"] as const,
  confirmedBy: "u-owner-1",
});

describe("gate-queries (EBATT-705)", () => {
  it("1: confirms a cohort with no rows and returns the written row", async () => {
    seedCohort("icoh_gate_1");
    const outcome = await confirmGate(d1, input("icoh_gate_1"));
    if (outcome.kind !== "confirmed") throw new Error(`expected confirmed, got ${outcome.kind}`);
    const { confirmation } = outcome;
    expect(confirmation.id.startsWith("igc_")).toBe(true);
    expect(confirmation.cohortId).toBe("icoh_gate_1");
    expect(confirmation.confirmedBy).toBe("u-owner-1");
    expect(typeof confirmation.confirmedAt).toBe("string");
    expect(confirmation.confirmedAt.length).toBeGreaterThan(0);
    expect(confirmation.itemIds).toEqual(["G-1", "G-2", "G-3", "G-4"]);
    expect(confirmation.checklistVersion).toBe("A4-gate@1");
    expect(confirmation.consentTextVersion).toBe("consent@1");

    const raw = await rowById(confirmation.id);
    expect(raw?.items_json).toBe('["G-1","G-2","G-3","G-4"]');
    expect(raw?.revoked_at).toBeNull();
  });

  it("2: a second confirm with the same versions is already_confirmed and writes nothing", async () => {
    seedCohort("icoh_gate_2");
    await confirmGate(d1, input("icoh_gate_2"));
    expect(await confirmGate(d1, input("icoh_gate_2"))).toEqual({ kind: "already_confirmed" });
    expect(await countRows("icoh_gate_2")).toBe(1);
  });

  it("3: a different checklist version confirms beside a stale unrevoked row", async () => {
    seedCohort("icoh_gate_3");
    const first = await confirmGate(d1, input("icoh_gate_3"));
    expect(first.kind).toBe("confirmed");
    const second = await confirmGate(d1, { ...input("icoh_gate_3"), checklistVersion: "A4-gate@0" });
    expect(second.kind).toBe("confirmed");
    expect(await countRows("icoh_gate_3")).toBe(2);
  });

  it("4: revoking keeps the row and its data, and sets the revoked columns", async () => {
    seedCohort("icoh_gate_4");
    const outcome = await confirmGate(d1, input("icoh_gate_4"));
    if (outcome.kind !== "confirmed") throw new Error(`expected confirmed, got ${outcome.kind}`);
    const before = await rowById(outcome.confirmation.id);

    expect(await revokeGate(d1, {
      cohortId: "icoh_gate_4", revokedBy: "u-super-1", reason: "regressed",
    })).toBe(1);

    const after = await rowById(outcome.confirmation.id);
    expect(after?.items_json).toBe(before?.items_json);
    expect(after?.confirmed_by).toBe(before?.confirmed_by);
    expect(after?.confirmed_at).toBe(before?.confirmed_at);
    expect(typeof after?.revoked_at).toBe("string");
    expect(after?.revoked_by).toBe("u-super-1");
    expect(after?.revoke_reason).toBe("regressed");
    expect(await countRows("icoh_gate_4")).toBe(1);
  });

  it("5: revoking with no unrevoked row changes nothing and returns 0", async () => {
    seedCohort("icoh_gate_5a");
    expect(await revokeGate(d1, {
      cohortId: "icoh_gate_5a", revokedBy: "u-super-1", reason: "nothing",
    })).toBe(0);

    seedCohort("icoh_gate_5b");
    seedCohort("icoh_gate_5b_other");
    db.exec(`
      INSERT INTO interview_gate_confirmations
        (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by,
         confirmed_at, revoked_at, revoked_by, revoke_reason)
      VALUES ('igc_already_revoked', 'icoh_gate_5b', 'A4-gate@1', 'consent@1', '[]', 'u-owner',
              '2026-11-14 00:00:00', '2026-11-14 01:00:00', 'u-super-0', 'earlier');
    `);
    expect(await revokeGate(d1, {
      cohortId: "icoh_gate_5b", revokedBy: "u-super-1", reason: "again",
    })).toBe(0);
  });

  it("5b: a revocation leaves an earlier revoked_at, revoked_by and reason untouched (A2)", async () => {
    seedCohort("icoh_gate_5c");
    db.exec(`
      INSERT INTO interview_gate_confirmations
        (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by,
         confirmed_at, revoked_at, revoked_by, revoke_reason)
      VALUES ('igc_old_revoked', 'icoh_gate_5c', 'A4-gate@0', 'consent@0', '[]', 'u-owner',
              '2026-11-14 00:00:00', '2000-01-01 00:00:00', 'u-old', 'old');
    `);
    const outcome = await confirmGate(d1, input("icoh_gate_5c"));
    if (outcome.kind !== "confirmed") throw new Error(`expected confirmed, got ${outcome.kind}`);

    expect(await revokeGate(d1, {
      cohortId: "icoh_gate_5c", revokedBy: "u-super-1", reason: "sprint 2",
    })).toBe(1);

    const old = await rowById("igc_old_revoked");
    expect(old?.revoked_at).toBe("2000-01-01 00:00:00");
    expect(old?.revoked_by).toBe("u-old");
    expect(old?.revoke_reason).toBe("old");
  });

  it("6: listGateConfirmations is newest first and breaks a same-second tie by rowid", async () => {
    seedCohort("icoh_gate_6");
    const insert = (id: string, confirmedAt: string): string =>
      `INSERT INTO interview_gate_confirmations
         (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by, confirmed_at)
       VALUES ('${id}', 'icoh_gate_6', 'A4-gate@1', 'consent@1', '[]', 'u-owner', '${confirmedAt}');`;
    db.exec(insert("igc_tie_first", "2026-11-14 00:00:00"));
    db.exec(insert("igc_tie_second", "2026-11-14 00:00:00"));
    db.exec(insert("igc_newest", "2026-11-14 01:00:00"));

    expect((await listGateConfirmations(d1, "icoh_gate_6")).map((row) => row.id)).toEqual([
      "igc_newest", "igc_tie_second", "igc_tie_first",
    ]);
  });

  it("7: currentGateConfirmationSql selects exactly the rows isCurrentConfirmation calls current", async () => {
    seedCohort("icoh_gate_7");
    seedCohort("icoh_gate_7_other");
    const fixtures = [
      { id: "igc_current", cohortId: "icoh_gate_7", checklistVersion: "A4-gate@1", consentTextVersion: "consent@1", revokedAt: null },
      { id: "igc_revoked", cohortId: "icoh_gate_7", checklistVersion: "A4-gate@1", consentTextVersion: "consent@1", revokedAt: "2026-11-14 01:00:00" },
      { id: "igc_old_checklist", cohortId: "icoh_gate_7", checklistVersion: "A4-gate@0", consentTextVersion: "consent@1", revokedAt: null },
      { id: "igc_old_consent", cohortId: "icoh_gate_7", checklistVersion: "A4-gate@1", consentTextVersion: "consent@0", revokedAt: null },
      { id: "igc_other_cohort", cohortId: "icoh_gate_7_other", checklistVersion: "A4-gate@1", consentTextVersion: "consent@1", revokedAt: null },
    ] satisfies ReadonlyArray<{
      id: string; cohortId: string; checklistVersion: string;
      consentTextVersion: string; revokedAt: string | null;
    }>;
    for (const fixture of fixtures) {
      db.exec(`
        INSERT INTO interview_gate_confirmations
          (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by,
           confirmed_at, revoked_at) VALUES
          ('${fixture.id}', '${fixture.cohortId}', '${fixture.checklistVersion}',
           '${fixture.consentTextVersion}', '[]', 'u-owner', '2026-11-14 00:00:00',
           ${fixture.revokedAt === null ? "NULL" : `'${fixture.revokedAt}'`});
      `);
    }

    const { results } = await d1
      .prepare(currentGateConfirmationSql("?1", "?2", "?3"))
      .bind("icoh_gate_7", "A4-gate@1", "consent@1")
      .all<{ id: string }>();
    const selected = (results ?? []).map((row) => row.id).sort();

    const versions = { checklistVersion: "A4-gate@1", consentTextVersion: "consent@1" };
    const predicate = fixtures
      .filter((fixture) => fixture.cohortId === "icoh_gate_7" && isCurrentConfirmation(
        { ...fixture, itemIds: [], confirmedBy: "u-owner", confirmedAt: "2026-11-14 00:00:00", revokedBy: null, revokeReason: null } as InterviewGateConfirmation,
        versions,
      ))
      .map((fixture) => fixture.id)
      .sort();

    expect(selected).toEqual(["igc_current"]);
    expect(selected).toEqual(predicate);
  });

  it("8: a malformed items_json reads as no items and does not throw", async () => {
    seedCohort("icoh_gate_8");
    db.exec(`
      INSERT INTO interview_gate_confirmations
        (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
      VALUES ('igc_bad_json', 'icoh_gate_8', 'A4-gate@1', 'consent@1', 'not json', 'u-owner');
    `);
    const rows = await listGateConfirmations(d1, "icoh_gate_8");
    expect(rows).toHaveLength(1);
    expect(rows[0].itemIds).toEqual([]);
  });
});
