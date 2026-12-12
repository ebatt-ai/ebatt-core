/**
 * EBATT-701 Sprint 5: src/lib/interviews/cohort-queries.ts over real SQLite (SPEC §5 Sprint 5
 * cases 1–4). Applies migration 0100 to `:memory:` through a small in-test D1 adapter with real
 * `meta.changes`, because the guard is a single `INSERT … SELECT … WHERE NOT EXISTS` whose
 * blocked-insert vs written distinction only exists on a real engine (plan Phase 5.5).
 *
 * Proves: an invited cohort is created open with aiEnabled false and is listed; two open invited
 * cohorts for one guide are allowed; a second open registration_users cohort is refused while the
 * table keeps exactly one open row, registration_vendors is accepted beside it, and closing the
 * first re-opens the door; listCohorts is newest first (A2 seeds explicit created_at values).
 * Does NOT prove: the route's auth chain (admin-interview-cohorts-route.test.ts) or concurrent
 * creates racing on the guard (the single statement is the guarantee).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  createCohort, getCohort, listCohorts, updateCohort,
} from "@/lib/interviews/cohort-queries";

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
const sql0111 = migration("interview-cohort-closed-at");

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

/**
 * D1Database-shaped adapter (prepare → bind → all/first/run) over node:sqlite. `run` reports the
 * engine's real `changes`, which is how createCohort tells a blocked INSERT from a written one.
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
  db.exec(sql0111);
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

const created = (outcome: Awaited<ReturnType<typeof createCohort>>) => {
  if (outcome.kind !== "created") throw new Error(`expected created, got ${outcome.kind}`);
  return outcome.cohort;
};

const openRegistrationCount = async (kind: string): Promise<number> => {
  const row = await d1
    .prepare("SELECT COUNT(*) AS n FROM interview_cohorts WHERE kind = ? AND status = 'open'")
    .bind(kind)
    .first<{ n: number }>();
  return Number(row?.n ?? -1);
};

describe("cohort-queries (EBATT-701)", () => {
  it("1: creates an invited cohort open with aiEnabled false, readable through listCohorts", async () => {
    const cohort = created(await createCohort(
      d1,
      { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false },
      "u-operator-1",
    ));
    expect(cohort.id.startsWith("icoh_")).toBe(true);
    expect(cohort.kind).toBe("invited");
    expect(cohort.guideId).toBe("A4");
    expect(cohort.status).toBe("open");
    expect(cohort.aiEnabled).toBe(false);
    expect(cohort.createdBy).toBe("u-operator-1");
    expect(cohort.closedAt).toBeNull();
    expect((await listCohorts(d1)).map((c) => c.id)).toContain(cohort.id);
  });

  it("2: creates two open invited cohorts for the same guide", async () => {
    const first = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers A", aiEnabled: false }, "u-operator-1",
    ));
    const second = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers B", aiEnabled: true }, "u-operator-1",
    ));
    expect(second.id).not.toBe(first.id);
    expect(await openRegistrationCount("invited")).toBe(2);
  });

  it("3: refuses a second open registration cohort and re-opens after close", async () => {
    const first = created(await createCohort(
      d1, { kind: "registration_users", guideId: "NS", name: "Registration", aiEnabled: false }, "u-operator-1",
    ));
    const blocked = await createCohort(
      d1, { kind: "registration_users", guideId: "NS", name: "Registration again", aiEnabled: false }, "u-operator-1",
    );
    expect(blocked).toEqual({ kind: "registration_open" });
    expect(await openRegistrationCount("registration_users")).toBe(1);

    created(await createCohort(
      d1, { kind: "registration_vendors", guideId: "NS", name: "Vendors", aiEnabled: false }, "u-operator-1",
    ));
    expect(await openRegistrationCount("registration_vendors")).toBe(1);

    await d1.prepare("UPDATE interview_cohorts SET status = 'closed' WHERE id = ?").bind(first.id).run();
    created(await createCohort(
      d1, { kind: "registration_users", guideId: "NS", name: "Registration reopened", aiEnabled: false }, "u-operator-1",
    ));
    expect(await openRegistrationCount("registration_users")).toBe(1);
  });

  it("4: lists newest first by explicit created_at (A2)", async () => {
    db.exec(`
      INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by, created_at) VALUES
        ('icoh_oldest', 'invited', 'A1', 'Oldest', 'u-operator-1', '2026-11-14 10:00:00'),
        ('icoh_middle', 'invited', 'A2', 'Middle', 'u-operator-1', '2026-11-14 11:00:00'),
        ('icoh_newest', 'invited', 'A3', 'Newest', 'u-operator-1', '2026-11-14 12:00:00');
    `);
    expect((await listCohorts(d1)).map((c) => c.id)).toEqual([
      "icoh_newest", "icoh_middle", "icoh_oldest",
    ]);
  });

  it("9: getCohort returns the cohort and null for an unknown id", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    expect(await getCohort(d1, cohort.id)).toEqual(cohort);
    expect(await getCohort(d1, "icoh_missing")).toBeNull();
  });

  it("10: updateCohort changes only the given fields and refreshes updated_at (A2)", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    await d1
      .prepare("UPDATE interview_cohorts SET updated_at = '2020-01-01 00:00:00' WHERE id = ?")
      .bind(cohort.id)
      .run();
    const outcome = await updateCohort(d1, cohort.id, { aiEnabled: true });
    if (outcome.kind !== "updated") throw new Error(`expected updated, got ${outcome.kind}`);
    expect(outcome.cohort.aiEnabled).toBe(true);
    expect(outcome.cohort.name).toBe(cohort.name);
    expect(outcome.cohort.kind).toBe(cohort.kind);
    expect(outcome.cohort.guideId).toBe(cohort.guideId);
    expect(outcome.cohort.status).toBe(cohort.status);
    expect(outcome.cohort.updatedAt).not.toBe("2020-01-01 00:00:00");
    const reread = await getCohort(d1, cohort.id);
    expect(reread?.aiEnabled).toBe(true);
    expect(reread?.updatedAt).not.toBe("2020-01-01 00:00:00");
  });

  it("11: an invited cohort changes status freely (closed, then open)", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    const closed = await updateCohort(d1, cohort.id, { status: "closed" });
    if (closed.kind !== "updated") throw new Error(`expected updated, got ${closed.kind}`);
    expect(closed.cohort.status).toBe("closed");
    expect((await getCohort(d1, cohort.id))?.status).toBe("closed");

    const reopened = await updateCohort(d1, cohort.id, { status: "open" });
    if (reopened.kind !== "updated") throw new Error(`expected updated, got ${reopened.kind}`);
    expect(reopened.cohort.status).toBe("open");
    expect((await getCohort(d1, cohort.id))?.status).toBe("open");
  });

  it("14: closing sets a non-null closedAt and getCohort agrees (EBATT-846 C4)", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    const closed = await updateCohort(d1, cohort.id, { status: "closed" });
    if (closed.kind !== "updated") throw new Error(`expected updated, got ${closed.kind}`);
    expect(closed.cohort.status).toBe("closed");
    expect(closed.cohort.closedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect((await getCohort(d1, cohort.id))?.closedAt).toBe(closed.cohort.closedAt);
  });

  it("15: a second close leaves closedAt unchanged (EBATT-846 C5)", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    const first = await updateCohort(d1, cohort.id, { status: "closed" });
    if (first.kind !== "updated") throw new Error(`expected updated, got ${first.kind}`);
    await d1
      .prepare("UPDATE interview_cohorts SET closed_at = '2000-01-01 00:00:00' WHERE id = ?")
      .bind(cohort.id)
      .run();
    const second = await updateCohort(d1, cohort.id, { status: "closed" });
    if (second.kind !== "updated") throw new Error(`expected updated, got ${second.kind}`);
    expect(second.cohort.closedAt).toBe("2000-01-01 00:00:00");
  });

  it("16: reopening clears closedAt and a new close writes a later value (EBATT-846 C6)", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    await updateCohort(d1, cohort.id, { status: "closed" });
    await d1
      .prepare("UPDATE interview_cohorts SET closed_at = '2000-01-01 00:00:00' WHERE id = ?")
      .bind(cohort.id)
      .run();

    const reopened = await updateCohort(d1, cohort.id, { status: "open" });
    if (reopened.kind !== "updated") throw new Error(`expected updated, got ${reopened.kind}`);
    expect(reopened.cohort.closedAt).toBeNull();

    const reclosed = await updateCohort(d1, cohort.id, { status: "closed" });
    if (reclosed.kind !== "updated") throw new Error(`expected updated, got ${reclosed.kind}`);
    expect(reclosed.cohort.closedAt).not.toBeNull();
    expect(reclosed.cohort.closedAt! > "2000-01-01 00:00:00").toBe(true);
  });

  it("17: a name-only patch on a closed cohort leaves closedAt unchanged (EBATT-846 C7)", async () => {
    const cohort = created(await createCohort(
      d1, { kind: "invited", guideId: "A4", name: "Installers", aiEnabled: false }, "u-operator-1",
    ));
    const closed = await updateCohort(d1, cohort.id, { status: "closed" });
    if (closed.kind !== "updated") throw new Error(`expected updated, got ${closed.kind}`);
    const renamed = await updateCohort(d1, cohort.id, { name: "Installers renamed" });
    if (renamed.kind !== "updated") throw new Error(`expected updated, got ${renamed.kind}`);
    expect(renamed.cohort.name).toBe("Installers renamed");
    expect(renamed.cohort.closedAt).toBe(closed.cohort.closedAt);
  });

  it("12: re-opening a registration cohort is refused while another of its kind is open", async () => {
    const opener = created(await createCohort(
      d1, { kind: "registration_users", guideId: "NS", name: "Open registration", aiEnabled: false }, "u-operator-1",
    ));
    await d1
      .prepare(
        `INSERT INTO interview_cohorts (id, kind, guide_id, name, status, created_by)
         VALUES ('icoh_closed_registration', 'registration_users', 'NS', 'Closed registration', 'closed', 'u-operator-1')`,
      )
      .run();

    const blocked = await updateCohort(d1, "icoh_closed_registration", { status: "open" });
    expect(blocked).toEqual({ kind: "registration_open" });
    expect((await getCohort(d1, "icoh_closed_registration"))?.status).toBe("closed");

    await updateCohort(d1, opener.id, { status: "closed" });
    const reopened = await updateCohort(d1, "icoh_closed_registration", { status: "open" });
    if (reopened.kind !== "updated") throw new Error(`expected updated, got ${reopened.kind}`);
    expect(reopened.cohort.status).toBe("open");
    expect((await getCohort(d1, "icoh_closed_registration"))?.status).toBe("open");
  });

  it("13: updateCohort on an unknown id is not_found", async () => {
    expect(await updateCohort(d1, "icoh_missing", { name: "x" })).toEqual({ kind: "not_found" });
  });
});
