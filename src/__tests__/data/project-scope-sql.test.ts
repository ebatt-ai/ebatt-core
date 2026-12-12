/**
 * EBATT-673 (MT-P1B-S2) Sprint 2: the org-scope SQL and the project accessors over real SQLite.
 *
 * Stub tables (project_contexts with the columns the accessors read/write, memberships,
 * organisations and the three evidence tables) plus a small in-test D1 adapter, because the
 * predicate's EXISTS subquery and the create read-back are engine behaviour a mock cannot show.
 *
 * Proves: A4 (live membership decides below a team/all scope), own-access isolation, the write
 * clause vs a viewer, cross-org isolation, a stale role and a deleted membership failing closed,
 * A2 (operator actor creates and lists in their personal org), and the creator rule for strings.
 * Does NOT prove production counts (spec §9) or Runtime Acceptance (spec §8.A, Sprint 3).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { OrgSummary } from "@/lib/orgs/types";
import { projectScope, type ProjectScopeInput } from "@/lib/data/project-scope";
import {
  archiveProjectContext,
  createProjectContext,
  deleteProjectContext,
  getProjectContext,
  listProjectContexts,
  patchProjectContext,
} from "@/lib/project-context/queries";

type Row = Record<string, unknown>;

const ORG_KERERU = "org_kereru";
const ORG_OTHER = "org_other";
const ORG_EBATT = "org_ebatt";
const A = "u-A";
const B = "u-B";
const C = "u-C";
const D = "u-D";
const V = "u-V";
const S = "u-S";
const S_ORG = "org_u_u-S";
const DRAFT_ORG = "org_draft";
const E = "u-E";

let db: SqliteDb;

/** A D1Database-shaped adapter over the local SQLite handle (prepare → bind → all/first/run). */
function d1(handle: SqliteDb): D1Database {
  const adapter = {
    prepare(query: string) {
      const stmt = handle.prepare(query);
      // `scripts/lib/local-d1-sqlite.ts` types SqliteStatement with only all() and no parameters;
      // the real node:sqlite binds positionally and run returns { changes: bigint }, so widen here.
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

function actorFor(orgId: string, kind: OrgSummary["kind"], role: string, access: string): ActorContext {
  return {
    org: { id: orgId, slug: orgId.replace(/^org_/, ""), kind, name: orgId },
    membershipRole: role as ActorContext["membershipRole"],
    projectAccess: access as ActorContext["projectAccess"],
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: kind === "operator",
  };
}

const scopeFor = (userId: string, orgId: string, role: string, access: string): ProjectScopeInput =>
  projectScope({ userId, actor: actorFor(orgId, orgId === ORG_EBATT ? "operator" : "business", role, access) });

const orgOf = (id: string): unknown =>
  db.prepare(`SELECT org_id FROM project_contexts WHERE id = ${lit(id)}`).all()[0]?.org_id;
const archivedAt = (id: string): unknown =>
  db.prepare(`SELECT archived_at FROM project_contexts WHERE id = ${lit(id)}`).all()[0]?.archived_at;

function member(userId: string, orgId: string, role = "member", access = "team"): void {
  db.exec(
    `INSERT INTO memberships (user_id, org_id, role, project_access) VALUES (${lit(userId)}, ${lit(orgId)}, ${lit(role)}, ${lit(access)});`,
  );
}

function project(id: string, userId: string, name: string, orgId: string | null, updatedAt = "2026-01-01T00:00:00Z"): void {
  db.exec(
    `INSERT INTO project_contexts (id, user_id, tenant_id, name, org_id, updated_at) VALUES (${lit(id)}, ${lit(userId)}, 'ebatt', ${lit(name)}, ${orgId === null ? "NULL" : lit(orgId)}, ${lit(updatedAt)});`,
  );
}

const LIST = { includeArchived: true, limit: 50, offset: 0 } as const;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec(`
    CREATE TABLE organisations (id TEXT PRIMARY KEY, kind TEXT NOT NULL);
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
      ieee485_result_json TEXT,
      dc_system_result_json TEXT,
      h2_vent_result_json TEXT,
      selected_battery_json TEXT NOT NULL DEFAULT '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}',
      sizing_inputs_json TEXT,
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
    CREATE TABLE doc_register (tenant_id TEXT, project_id TEXT, doc_type TEXT, current_status TEXT, org_id TEXT);
    CREATE TABLE ai_threads (id TEXT PRIMARY KEY, project_context_id TEXT, total_turns INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE quote_requests (project_id TEXT, user_id TEXT, sent_at TEXT, status TEXT);
    CREATE TABLE design_packages (project_id TEXT, status TEXT);
  `);

  member(A, ORG_KERERU, "member", "team");
  member(B, ORG_KERERU, "member", "team");
  member(D, ORG_KERERU, "member", "own");
  member(V, ORG_KERERU, "viewer", "team");
  member(C, ORG_OTHER, "owner", "all");
  member(S, ORG_EBATT, "admin", "all");
  member(S, S_ORG, "owner", "all");
  member(E, DRAFT_ORG, "owner", "all");

  project("p-a", A, "Alice project", ORG_KERERU);
  project("p-a-other", A, "Alice other-org project", ORG_OTHER, "2026-01-02T00:00:00Z");
  project("p-d", D, "Dave project", ORG_KERERU);
  project("p-c", C, "Carol project", ORG_OTHER);
  project("p-s", S, "Staff personal project", S_ORG);
});

afterEach(() => {
  db.close();
});

describe("project accessors over real SQLite (EBATT-673 D2/A3/A4)", () => {
  it("team access sees and lists a teammate's project", async () => {
    const handle = d1(db);
    const b = scopeFor(B, ORG_KERERU, "member", "team");

    expect((await getProjectContext(handle, "p-a", b))?.name).toBe("Alice project");
    const listed = await listProjectContexts(handle, b, LIST);
    expect(listed.items.map((p) => p.id).sort()).toEqual(["p-a", "p-d"]);
    expect(listed.total).toBe(2);
  });

  it("own access does not see a teammate's project but sees its own", async () => {
    const handle = d1(db);
    const d = scopeFor(D, ORG_KERERU, "member", "own");

    expect(await getProjectContext(handle, "p-a", d)).toBeNull();
    expect((await getProjectContext(handle, "p-d", d))?.name).toBe("Dave project");
    expect((await listProjectContexts(handle, d, LIST)).items.map((p) => p.id)).toEqual(["p-d"]);
  });

  it("a viewer reads but cannot patch or archive (A3)", async () => {
    const handle = d1(db);
    const v = scopeFor(V, ORG_KERERU, "viewer", "team");

    expect((await getProjectContext(handle, "p-a", v))?.name).toBe("Alice project");
    expect(await patchProjectContext(handle, "p-a", v, { name: "Hijacked" })).toBeNull();
    expect(await archiveProjectContext(handle, "p-a", v)).toBe(false);
    expect(orgOf("p-a")).toBe(ORG_KERERU);
    expect(archivedAt("p-a")).toBeNull();
    expect(db.prepare("SELECT name FROM project_contexts WHERE id = 'p-a'").all()[0]?.name).toBe(
      "Alice project",
    );
  });

  it("a team member with a write role patches a teammate's project", async () => {
    const handle = d1(db);
    const b = scopeFor(B, ORG_KERERU, "member", "team");

    const patched = await patchProjectContext(handle, "p-a", b, { name: "Renamed by B" });
    expect(patched?.name).toBe("Renamed by B");
    expect(db.prepare("SELECT name FROM project_contexts WHERE id = 'p-a'").all()[0]?.name).toBe(
      "Renamed by B",
    );
  });

  it("another org sees, lists and deletes nothing", async () => {
    const handle = d1(db);
    const c = scopeFor(C, ORG_OTHER, "owner", "all");

    expect(await getProjectContext(handle, "p-a", c)).toBeNull();
    expect((await listProjectContexts(handle, c, LIST)).items.map((p) => p.id).sort()).toEqual([
      "p-a-other",
      "p-c",
    ]);
    expect(await deleteProjectContext(handle, "p-a", c)).toBe(false);
    expect(db.prepare("SELECT id FROM project_contexts WHERE id = 'p-a'").all()).toHaveLength(1);
  });

  it("re-reads the live membership: a stale role and a deleted membership fail closed (A4)", async () => {
    const handle = d1(db);
    // Built while B is a 'member'; the row then becomes a viewer.
    const b = scopeFor(B, ORG_KERERU, "member", "team");
    db.exec(`UPDATE memberships SET role = 'viewer' WHERE user_id = ${lit(B)} AND org_id = ${lit(ORG_KERERU)};`);
    expect(await patchProjectContext(handle, "p-a", b, { name: "Stale write" })).toBeNull();

    db.exec(`DELETE FROM memberships WHERE user_id = ${lit(B)} AND org_id = ${lit(ORG_KERERU)};`);
    expect(await getProjectContext(handle, "p-a", b)).toBeNull();
  });

  it("creates an operator actor's project in their personal org, never org_ebatt (A2 test 1)", async () => {
    const handle = d1(db);
    const staff = projectScope({ userId: S, actor: actorFor(ORG_EBATT, "operator", "admin", "all") });

    const created = await createProjectContext(handle, staff, "ebatt", {
      name: "Staff project",
      projectType: "battery",
    });

    expect(orgOf(created.id)).toBe(S_ORG);
    expect(orgOf(created.id)).not.toBe(ORG_EBATT);
  });

  it("lists an operator actor's pre-existing personal-org project (A2 test 2)", async () => {
    const handle = d1(db);
    const staff = projectScope({ userId: S, actor: actorFor(ORG_EBATT, "operator", "admin", "all") });

    const listed = await listProjectContexts(handle, staff, LIST);
    expect(listed.items.map((p) => p.id)).toEqual(["p-s"]);
    expect(listed.total).toBe(1);
  });

  it("a string caller keeps the creator rule across orgs", async () => {
    const handle = d1(db);

    const listed = await listProjectContexts(handle, A, LIST);
    expect(listed.items.map((p) => p.id).sort()).toEqual(["p-a", "p-a-other"]);
    expect((await getProjectContext(handle, "p-a", A))?.name).toBe("Alice project");
    expect(await getProjectContext(handle, "p-d", A)).toBeNull();
  });
});

/** Insert a project in DRAFT_ORG; the predicate columns default to the empty-draft shape. */
function draftRow(
  id: string,
  opts: {
    isDefault?: number;
    systemVoltage?: number | null;
    archivedAt?: string | null;
    userId?: string;
    orgId?: string;
  } = {},
): void {
  const isDefault = opts.isDefault ?? 1;
  const voltage = opts.systemVoltage == null ? "NULL" : String(opts.systemVoltage);
  const archived = opts.archivedAt == null ? "NULL" : lit(opts.archivedAt);
  const userId = opts.userId ?? E;
  const orgId = opts.orgId ?? DRAFT_ORG;
  db.exec(
    `INSERT INTO project_contexts (id, user_id, tenant_id, name, org_id, is_default, system_voltage_v, archived_at)
     VALUES (${lit(id)}, ${lit(userId)}, 'ebatt', ${lit(id)}, ${lit(orgId)}, ${isDefault}, ${voltage}, ${archived});`,
  );
}

function insertThread(id: string, projectId: string, totalTurns: number): void {
  db.exec(
    `INSERT INTO ai_threads (id, project_context_id, total_turns) VALUES (${lit(id)}, ${lit(projectId)}, ${totalTurns});`,
  );
}

function insertDoc(projectId: string, orgId: string): void {
  db.exec(
    `INSERT INTO doc_register (tenant_id, project_id, doc_type, current_status, org_id) VALUES ('ebatt', ${lit(projectId)}, 'T1', 'S1', ${lit(orgId)});`,
  );
}

const draftScope = (): ProjectScopeInput => scopeFor(E, DRAFT_ORG, "owner", "all");
const ACTIVE = { includeArchived: false, limit: 50, offset: 0 } as const;
const ARCHIVED = { includeArchived: true, limit: 50, offset: 0 } as const;

describe("project list draft hygiene over real SQLite (EBATT-958 Sprint 1)", () => {
  it("lists an empty default flagged isDraft and isDefault (SPEC §5 test 1)", async () => {
    draftRow("d-empty");

    const listed = await listProjectContexts(d1(db), draftScope(), ACTIVE);

    expect(listed.items.map((p) => p.id)).toEqual(["d-empty"]);
    expect(listed.items[0].isDefault).toBe(true);
    expect(listed.items[0].isDraft).toBe(true);
    expect(listed.total).toBe(1);
    expect(listed.total).toBe(listed.items.length);
  });

  it("clears isDraft once the default holds a system voltage (test 2)", async () => {
    draftRow("d-sized", { systemVoltage: 48 });

    const listed = await listProjectContexts(d1(db), draftScope(), ACTIVE);

    expect(listed.items.map((p) => p.id)).toEqual(["d-sized"]);
    expect(listed.items[0].isDefault).toBe(true);
    expect(listed.items[0].isDraft).toBe(false);
    expect(listed.total).toBe(listed.items.length);
  });

  it("clears isDraft when the default has a chat turn (test 3)", async () => {
    draftRow("d-chat");
    insertThread("t-chat", "d-chat", 2);

    const listed = await listProjectContexts(d1(db), draftScope(), ACTIVE);

    expect(listed.items.map((p) => p.id)).toEqual(["d-chat"]);
    expect(listed.items[0].isDraft).toBe(false);
    expect(listed.total).toBe(listed.items.length);
  });

  it("counts a document only when it is in the project's own org (test 4)", async () => {
    draftRow("d-doc-own");
    insertDoc("d-doc-own", DRAFT_ORG);
    draftRow("d-doc-other");
    insertDoc("d-doc-other", ORG_OTHER);

    const listed = await listProjectContexts(d1(db), draftScope(), ACTIVE);

    expect(listed.items.map((p) => p.id).sort()).toEqual(["d-doc-other", "d-doc-own"]);
    expect(listed.items.find((p) => p.id === "d-doc-own")?.isDraft).toBe(false);
    expect(listed.items.find((p) => p.id === "d-doc-other")?.isDraft).toBe(true);
    expect(listed.total).toBe(listed.items.length);
  });

  it("never flags an empty non-default project (test 5)", async () => {
    draftRow("d-plain", { isDefault: 0 });

    const listed = await listProjectContexts(d1(db), draftScope(), ACTIVE);

    expect(listed.items.map((p) => p.id)).toEqual(["d-plain"]);
    expect(listed.items[0].isDraft).toBe(false);
    expect(listed.total).toBe(listed.items.length);
  });

  it("does not list another org's default (test 6)", async () => {
    draftRow("d-own");
    draftRow("d-other-org", { userId: C, orgId: ORG_OTHER });

    const listed = await listProjectContexts(d1(db), draftScope(), ACTIVE);

    expect(listed.items.map((p) => p.id)).toEqual(["d-own"]);
    expect(listed.total).toBe(1);
    expect(listed.total).toBe(listed.items.length);
  });

  it("applies the flag to archived rows and follows includeArchived (test 7)", async () => {
    draftRow("d-empty-archived", { archivedAt: "2026-01-03T00:00:00Z" });
    draftRow("d-sized-archived", { systemVoltage: 48, archivedAt: "2026-01-02T00:00:00Z" });

    const active = await listProjectContexts(d1(db), draftScope(), ACTIVE);
    expect(active.items).toEqual([]);
    expect(active.total).toBe(0);

    const all = await listProjectContexts(d1(db), draftScope(), ARCHIVED);
    expect(all.items.map((p) => p.id).sort()).toEqual(["d-empty-archived", "d-sized-archived"]);
    expect(all.items.find((p) => p.id === "d-empty-archived")?.isDraft).toBe(true);
    expect(all.items.find((p) => p.id === "d-sized-archived")?.isDraft).toBe(false);
    expect(all.total).toBe(all.items.length);
  });

  it("is derived, not latched: clearing the content brings the flag back (test 8)", async () => {
    draftRow("d-reversible");

    expect((await listProjectContexts(d1(db), draftScope(), ACTIVE)).items[0].isDraft).toBe(true);

    db.exec("UPDATE project_contexts SET system_voltage_v = 48 WHERE id = 'd-reversible';");
    expect((await listProjectContexts(d1(db), draftScope(), ACTIVE)).items[0].isDraft).toBe(false);

    db.exec("UPDATE project_contexts SET system_voltage_v = NULL WHERE id = 'd-reversible';");
    expect((await listProjectContexts(d1(db), draftScope(), ACTIVE)).items[0].isDraft).toBe(true);
  });
});
