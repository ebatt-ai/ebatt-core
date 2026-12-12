/**
 * EBATT-926 Sprint 1: ensureDefaultProject over real SQLite.
 *
 * A regex mock cannot prove the `CASE WHEN ${DRAFT_IS_EMPTY_SQL}` archive-on-clear or the
 * correlated `NOT EXISTS` subqueries; this suite executes the exact statements against
 * Node 22's built-in `node:sqlite` with a stub schema copied from
 * `src/__tests__/data/project-scope-sql.test.ts` (extended with `sizing_inputs_json`,
 * `ai_threads` and `doc_register.org_id`).
 *
 * Does NOT prove production counts or Runtime Acceptance (RA-926a, Sprint 4).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { ensureDefaultProject } from "@/lib/project-context/ensure-default";
import { DEFAULT_PROJECT_NAME, DRAFT_IS_EMPTY_SQL } from "@/lib/project-context/draft-project";
import type { ProjectScopeInput } from "@/lib/data/project-scope";

type Row = Record<string, unknown>;

const ORG_A = "org_a";
const ORG_B = "org_b";
const U = "u-926";
const TENANT = "ebatt";

let db: SqliteDb;

/** A D1Database-shaped adapter over the local SQLite handle (prepare → bind → all/first/run). */
function d1(handle: SqliteDb): D1Database {
  const adapter = {
    prepare(query: string) {
      const stmt = handle.prepare(query);
      const widened = stmt as unknown as {
        all: (...args: unknown[]) => Row[];
        run: (...args: unknown[]) => { changes: number | bigint };
      };
      let args: unknown[] = [];
      const statement = {
        bind: (...values: unknown[]) => ((args = values), statement),
        all: async () => ({ results: widened.all(...args), success: true, meta: {} }),
        first: async () => widened.all(...args)[0] ?? null,
        run: async () => {
          const n = Number(widened.run(...args).changes);
          return { success: true, meta: { changes: n, duration: 0 } };
        },
      };
      return statement;
    },
  };
  return adapter as unknown as D1Database;
}

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const scopeB: ProjectScopeInput = {
  kind: "org", userId: U, orgId: ORG_B, role: "member", projectAccess: "team",
};
const scopeA: ProjectScopeInput = {
  kind: "org", userId: U, orgId: ORG_A, role: "member", projectAccess: "team",
};

function project(id: string, orgId: string, extra: { active?: boolean; voltage?: number } = {}): void {
  db.exec(
    `INSERT INTO project_contexts (id, user_id, tenant_id, org_id, name, created_at, updated_at, is_default, system_voltage_v)
     VALUES (${lit(id)}, ${lit(U)}, ${lit(TENANT)}, ${lit(orgId)}, ${lit(DEFAULT_PROJECT_NAME)},
             '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', ${extra.active ? 1 : 0},
             ${extra.voltage === undefined ? "NULL" : String(extra.voltage)});`,
  );
}

function row(id: string): Row {
  return db.prepare(`SELECT * FROM project_contexts WHERE id = ${lit(id)}`).all()[0] as Row;
}

function count(): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM project_contexts").all()[0] as { n: number }).n;
}

/** Direct DRAFT_IS_EMPTY_SQL evaluation for one project row. */
function isEmptyViaSql(id: string): boolean {
  const sql = `SELECT CASE WHEN ${DRAFT_IS_EMPTY_SQL} THEN 1 ELSE 0 END AS empty
                 FROM project_contexts WHERE id = ${lit(id)}`;
  return (db.prepare(sql).all()[0] as { empty: number }).empty === 1;
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec(`
    CREATE TABLE memberships (
      user_id TEXT NOT NULL,
      org_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      project_access TEXT NOT NULL DEFAULT 'own',
      PRIMARY KEY (user_id, org_id)
    );
    CREATE TABLE project_contexts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      org_id TEXT,
      name TEXT NOT NULL,
      project_code TEXT,
      created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z',
      updated_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00Z',
      archived_at TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      stage INTEGER NOT NULL DEFAULT 1,
      stage_statuses_json TEXT NOT NULL DEFAULT '{}',
      project_type TEXT NOT NULL DEFAULT 'battery',
      application TEXT,
      location_json TEXT NOT NULL DEFAULT '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}',
      system_voltage_v INTEGER,
      load_profile_json TEXT NOT NULL DEFAULT '{"presetId":null,"steps":[]}',
      backup_time_minutes INTEGER,
      temperature_range_json TEXT,
      redundancy TEXT,
      standards_json TEXT NOT NULL DEFAULT '[]',
      chemistry_preference TEXT,
      seismic_zone TEXT,
      sizing_inputs_json TEXT,
      ieee485_result_json TEXT,
      dc_system_result_json TEXT,
      h2_vent_result_json TEXT,
      selected_battery_json TEXT NOT NULL DEFAULT '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}',
      shortlist_battery_ids_json TEXT NOT NULL DEFAULT '[]',
      risk_assessment_json TEXT,
      escalation_status TEXT,
      escalation_id TEXT,
      rfq_id TEXT,
      rfq_status TEXT,
      manufacturers_invited_json TEXT NOT NULL DEFAULT '[]',
      normalised_quote_ids_json TEXT NOT NULL DEFAULT '[]',
      selected_quote_id TEXT,
      room_dimensions_json TEXT NOT NULL DEFAULT '{"lengthM":null,"widthM":null,"heightM":null}',
      cabinet_placements_json TEXT NOT NULL DEFAULT '[]',
      clearance_validation_json TEXT,
      h2_zone_result_json TEXT,
      layout_artifacts_json TEXT NOT NULL DEFAULT '{}',
      layout_basis_json TEXT,
      vent_ports_json TEXT NOT NULL DEFAULT '[]',
      ventilation_result_json TEXT,
      sector_preset TEXT,
      selected_candidate_index INTEGER,
      placement_overrides_json TEXT,
      drawing_set_json TEXT,
      document_register_id TEXT,
      design_package_id TEXT,
      compliance_checklist_items_json TEXT NOT NULL DEFAULT '[]',
      hybrid_topology INTEGER,
      hybrid_simulation_id TEXT,
      hybrid_optimisation_id TEXT,
      hybrid_selected_design_json TEXT,
      primary_conversation_id TEXT,
      pinned_artifact_ids_json TEXT NOT NULL DEFAULT '[]',
      version_label TEXT,
      parent_version_id TEXT
    );
    CREATE UNIQUE INDEX idx_project_contexts_default
      ON project_contexts(user_id, tenant_id) WHERE is_default = 1;
    CREATE TABLE ai_threads (id TEXT PRIMARY KEY, project_context_id TEXT, total_turns INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE doc_register (id TEXT PRIMARY KEY, project_id TEXT, tenant_id TEXT, org_id TEXT);
  `);

  db.exec(
    `INSERT INTO memberships (user_id, org_id, role, project_access) VALUES
       (${lit(U)}, ${lit(ORG_A)}, 'owner', 'all'),
       (${lit(U)}, ${lit(ORG_B)}, 'owner', 'all');`,
  );
});

afterEach(() => {
  db.close();
});

describe("ensureDefaultProject over real SQLite (EBATT-926 Sprint 1)", () => {
  it("case 1: a fresh call in org B creates one project in B, marked default", async () => {
    const result = await ensureDefaultProject(d1(db), TENANT, scopeB);

    expect(result.created).toBe(true);
    expect(count()).toBe(1);
    const created = row(result.id);
    expect(created.org_id).toBe(ORG_B);
    expect(created.is_default).toBe(1);
    expect(created.archived_at).toBeNull();
    expect(created.project_code).toBe(result.projectCode);
  });

  it("case 2: an empty org-A default is cleared and archived; the B project becomes default", async () => {
    project("default-a", ORG_A, { active: true });

    const result = await ensureDefaultProject(d1(db), TENANT, scopeB);

    expect(result.created).toBe(true);
    expect(count()).toBe(2); // no row deleted
    const oldDefault = row("default-a");
    expect(oldDefault.is_default).toBe(0);
    expect(oldDefault.archived_at).not.toBeNull();
    expect(row(result.id).is_default).toBe(1);
  });

  it("case 3: a non-empty org-A default is cleared but stays unarchived", async () => {
    project("default-a", ORG_A, { active: true, voltage: 48 });

    const result = await ensureDefaultProject(d1(db), TENANT, scopeB);

    const oldDefault = row("default-a");
    expect(oldDefault.is_default).toBe(0);
    expect(oldDefault.archived_at).toBeNull();
    expect(row(result.id).org_id).toBe(ORG_B);
  });

  it("case 4: the second call in org B returns the same project and creates nothing", async () => {
    const first = await ensureDefaultProject(d1(db), TENANT, scopeB);
    const second = await ensureDefaultProject(d1(db), TENANT, scopeB);

    expect(second.created).toBe(false);
    expect(second.id).toBe(first.id);
    expect(count()).toBe(1);
  });

  it("case 5: returning to org A re-claims the archived empty draft without a third project", async () => {
    const a1 = await ensureDefaultProject(d1(db), TENANT, scopeA);
    const b = await ensureDefaultProject(d1(db), TENANT, scopeB);
    expect(b.id).not.toBe(a1.id);
    expect(row(a1.id).archived_at).not.toBeNull();

    const a2 = await ensureDefaultProject(d1(db), TENANT, scopeA);

    expect(a2.created).toBe(false);
    expect(a2.id).toBe(a1.id);
    expect(count()).toBe(2);
    const reclaimed = row(a1.id);
    expect(reclaimed.is_default).toBe(1);
    expect(reclaimed.archived_at).toBeNull();
    expect(row(b.id).is_default).toBe(0);
  });

  it("case 6: DRAFT_IS_EMPTY_SQL semantics across every evidence column", () => {
    project("p-base", ORG_B);
    expect(isEmptyViaSql("p-base")).toBe(true);

    const nonEmptyUpdates = [
      "system_voltage_v = 48",
      "backup_time_minutes = 30",
      "application = 'data_center'",
      "chemistry_preference = 'lithium_ion'",
      "sizing_inputs_json = '{\"kw\":100}'",
      "ieee485_result_json = '{\"ok\":true}'",
      `load_profile_json = '{"presetId":"dc","steps":[]}'`,
    ];
    for (const [index, set] of nonEmptyUpdates.entries()) {
      project(`p-nonempty-${index}`, ORG_B);
      db.exec(`UPDATE project_contexts SET ${set} WHERE id = ${lit(`p-nonempty-${index}`)};`);
      expect(isEmptyViaSql(`p-nonempty-${index}`), set).toBe(false);
    }

    // ai_threads: total_turns = 0 is not evidence; > 0 is.
    project("p-thread-0", ORG_B);
    db.exec(`INSERT INTO ai_threads (id, project_context_id, total_turns) VALUES ('t0', 'p-thread-0', 0);`);
    expect(isEmptyViaSql("p-thread-0")).toBe(true);
    db.exec(`UPDATE ai_threads SET total_turns = 1 WHERE id = 't0';`);
    expect(isEmptyViaSql("p-thread-0")).toBe(false);

    // doc_register: a doc in another org is not evidence; the project's own org is.
    project("p-doc", ORG_B);
    db.exec(`INSERT INTO doc_register (id, project_id, tenant_id, org_id) VALUES ('d-other', 'p-doc', ${lit(TENANT)}, ${lit(ORG_A)});`);
    expect(isEmptyViaSql("p-doc")).toBe(true);
    db.exec(`INSERT INTO doc_register (id, project_id, tenant_id, org_id) VALUES ('d-own', 'p-doc', ${lit(TENANT)}, ${lit(ORG_B)});`);
    expect(isEmptyViaSql("p-doc")).toBe(false);
  });

  it("case 7: the partial unique index rejects a second is_default = 1 row", () => {
    project("p1", ORG_B, { active: true });
    project("p2", ORG_B);

    expect(() => db.exec(`UPDATE project_contexts SET is_default = 1 WHERE id = 'p2';`)).toThrow(/UNIQUE/);
  });
});
