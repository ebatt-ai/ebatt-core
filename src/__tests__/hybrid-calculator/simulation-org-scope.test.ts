/**
 * EBATT-681 (MT_P1B_S3) Sprint 5: simulation accessors on the org-scope kernel, over real SQLite.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock of the
 * code under test: migrations 0086 and 0093 are applied for real, so `hybrid_simulations.org_id`
 * and the `hybrid_simulations_default_org` trigger behave exactly as on D1. Covers spec §5 S4
 * tests 1–4 (list, owned read, delete with A9 RETURNING, create stamping) plus
 * `findByProjectContextId`.
 *
 * Proves: list/get/delete follow `project_access` and roles; a string caller keeps the creator
 * rule; another org is invisible; a viewer deletes nothing; `createSimulation` stamps the acting
 * org or lets the trigger assign the personal org, and an 'anonymous' row stays NULL.
 * Does NOT prove the route wiring (simulation-api.test.ts) nor production D1 state.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { D1Database } from "@/lib/cloudflare-types";
import { projectScope, type ProjectScope } from "@/lib/data/project-scope";
import {
  createSimulation,
  deleteSimulation,
  findByProjectContextId,
  getOwnedSimulationRow,
  listSimulations,
} from "@/lib/hybrid-calculator/queries";
import { TopologyType } from "@/lib/hybrid-calculator/engine/types";
import type { CreateSimulationParams } from "@/lib/hybrid-calculator/types";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const U_A = "u_a";
const U_B = "u_b";
const U_D = "u_d";
const U_V = "u_v";
const U_C = "u_c";
const ANON = "anonymous";

const P_A = "p_a";
const P_B = "p_b";
const S_A_ORG = "s-a-org";
const S_A_PERS = "s-a-pers";
const S_B_ORG = "s-b-org";
const S_C_OTHER = "s-c-other";
const S_ANON = "s-anon";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

/** An ActorContext literal; the tests pass the scopes the route builds from these. */
function actor(
  orgId: string,
  role: ActorContext["membershipRole"] = "member",
  access: ActorContext["projectAccess"] = "team",
): ActorContext {
  return {
    org: { id: orgId, slug: orgId, kind: "business", name: orgId },
    membershipRole: role,
    projectAccess: access,
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: false,
  };
}

const SCOPE_B_TEAM = (): ProjectScope => projectScope({ userId: U_B, actor: actor("org_kereru") });
const SCOPE_D_OWN = (): ProjectScope =>
  projectScope({ userId: U_D, actor: actor("org_kereru", "member", "own") });
const SCOPE_V_VIEWER = (): ProjectScope =>
  projectScope({ userId: U_V, actor: actor("org_kereru", "viewer", "team") });
const SCOPE_C_OTHER = (): ProjectScope =>
  projectScope({ userId: U_C, actor: actor("org_ra681_other", "owner", "all") });

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

/** A D1Database-shaped adapter over the real in-memory SQLite handle. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        statement.all(...args);
        return { results: [], success: true, meta: {} };
      },
      execute: () => statement.all(...args),
    };
    return prepared;
  };

  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          statement.execute();
          return { results: [], success: true, meta: {} };
        });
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

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all();
const scalar = (query: string): unknown => rows(query)[0]?.v;

/** Stub tables 0086 needs, plus the pre-0093 hybrid_simulations shape the accessors select. */
function createStubs(): void {
  handle.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user'
    );

    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);

    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT,
      vendor_type TEXT NOT NULL DEFAULT 'battery'
    ) STRICT;

    CREATE TABLE manufacturer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
      profile_status TEXT NOT NULL DEFAULT 'pending'
    ) STRICT;

    -- Post-0091 shape: the 0093 trigger reads project_contexts.org_id.
    CREATE TABLE project_contexts (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      org_id TEXT REFERENCES organisations(id),
      project_code TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );

    -- 0072's quote_requests columns the 0093 trigger and backfills read.
    CREATE TABLE quote_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      project_id TEXT REFERENCES project_contexts(id),
      org_id TEXT REFERENCES organisations(id)
    ) STRICT;

    -- 0024 + 0025 + 0036: every column the accessors and mapRow read. No org_id yet (0093 adds it).
    CREATE TABLE hybrid_simulations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_workflow_id TEXT,
      project_context_id TEXT REFERENCES project_contexts(id),
      topology INTEGER NOT NULL,
      control_mode INTEGER NOT NULL DEFAULT 1,
      latitude REAL NOT NULL,
      seed INTEGER NOT NULL,
      input_json TEXT NOT NULL,
      summary_json TEXT,
      r2_key TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      contact_email TEXT,
      contact_name TEXT,
      contact_company TEXT,
      contact_phone TEXT,
      request_discussion INTEGER DEFAULT 0,
      request_quote INTEGER DEFAULT 0,
      lead_captured INTEGER DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE user_batteries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      model_name TEXT NOT NULL
    ) STRICT;

    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power'), ('ethospower', 'EthosPower');

    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES
      ('${U_A}', 'a@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_B}', 'b@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_D}', 'd@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_V}', 'v@example.test', 1, 'active', 'ebatt', 'user'),
      ('${U_C}', 'c@example.test', 1, 'active', 'ebatt', 'user');
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name)
      VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power'),
             ('org_ra681_other', 'ra681-other', 'business', 'RA681 Other');
  `);
  handle.exec(migration("org-owned-rfqs-sims-batteries"));

  // 0086 gave every user a personal owner/all org; these are the memberships the tests vary.
  handle.exec(`
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('${U_A}', 'org_kereru', 'member', 'team', 0, 'signup'),
      ('${U_B}', 'org_kereru', 'member', 'team', 0, 'signup'),
      ('${U_D}', 'org_kereru', 'member', 'own', 0, 'signup'),
      ('${U_V}', 'org_kereru', 'viewer', 'team', 0, 'signup'),
      ('${U_C}', 'org_ra681_other', 'owner', 'all', 1, 'signup');
  `);

  // Added after 0086 so it has no personal org: the signed-out shared id keeps org_id NULL.
  handle.exec(`INSERT INTO users (id, email) VALUES ('${ANON}', 'anonymous@example.test');`);

  handle.exec(`
    INSERT INTO project_contexts (id, user_id, org_id, project_code) VALUES
      ('${P_A}', '${U_A}', 'org_kereru', 'ra681-project-a'),
      ('${P_B}', '${U_B}', 'org_kereru', 'ra681-project-b');
    INSERT INTO hybrid_simulations
      (id, user_id, project_workflow_id, project_context_id, topology, control_mode, latitude,
       seed, input_json, status, r2_key, org_id)
    VALUES
      ('${S_A_ORG}', '${U_A}', 'wf-1', '${P_A}', 1, 1, 0, 681, '{}', 'pending', 'simulations/${S_A_ORG}.json.gz', 'org_kereru'),
      ('${S_A_PERS}', '${U_A}', NULL, '${P_A}', 1, 1, 0, 681, '{}', 'pending', NULL, 'org_u_${U_A}'),
      ('${S_B_ORG}', '${U_B}', 'wf-2', '${P_B}', 1, 1, 0, 681, '{}', 'pending', NULL, 'org_kereru'),
      ('${S_C_OTHER}', '${U_C}', NULL, '${P_A}', 1, 1, 0, 681, '{}', 'pending', NULL, 'org_ra681_other'),
      ('${S_ANON}', '${ANON}', NULL, NULL, 1, 1, 0, 681, '{}', 'pending', NULL, NULL);
  `);
}

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  createStubs();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

const params = (
  userId: string,
  extra: Partial<CreateSimulationParams> = {},
): CreateSimulationParams => ({
  userId,
  topology: TopologyType.GENERATOR_ONLY,
  controlMode: 1,
  latitude: 0,
  seed: 681,
  inputJson: "{}",
  ...extra,
});

describe("EBATT-681 Sprint 5 — simulation accessors on the org rule", () => {
  it("1: list follows access and keeps the project filters (creator string sees own rows)", async () => {
    const stringIds = (await listSimulations(db, U_A)).map((row) => row.id);
    expect(stringIds).toEqual(expect.arrayContaining([S_A_ORG, S_A_PERS]));
    expect(stringIds).not.toContain(S_B_ORG);

    const teamIds = (await listSimulations(db, SCOPE_B_TEAM())).map((row) => row.id);
    expect(teamIds).toEqual(expect.arrayContaining([S_A_ORG, S_B_ORG]));
    expect(teamIds).not.toContain(S_A_PERS);
    expect(teamIds).not.toContain(S_C_OTHER);

    const ownIds = (await listSimulations(db, SCOPE_D_OWN())).map((row) => row.id);
    expect(ownIds).not.toContain(S_A_ORG);

    const otherIds = (await listSimulations(db, SCOPE_C_OTHER())).map((row) => row.id);
    expect(otherIds).toEqual([S_C_OTHER]);

    const byWorkflow = (await listSimulations(db, SCOPE_B_TEAM(), "wf-1")).map((row) => row.id);
    expect(byWorkflow).toEqual([S_A_ORG]);

    const byProject = (await listSimulations(db, SCOPE_B_TEAM(), undefined, P_A)).map(
      (row) => row.id,
    );
    expect(byProject).toEqual([S_A_ORG]);
  });

  it("2: getOwnedSimulationRow follows access, 'anonymous' keeps the creator rule", async () => {
    expect((await getOwnedSimulationRow(db, S_A_ORG, SCOPE_B_TEAM()))?.id).toBe(S_A_ORG);
    expect(await getOwnedSimulationRow(db, S_A_ORG, SCOPE_D_OWN())).toBeNull();
    expect(await getOwnedSimulationRow(db, S_A_ORG, SCOPE_C_OTHER())).toBeNull();

    expect((await getOwnedSimulationRow(db, S_A_ORG, U_A))?.id).toBe(S_A_ORG);
    expect(await getOwnedSimulationRow(db, S_A_ORG, U_B)).toBeNull();

    expect((await getOwnedSimulationRow(db, S_ANON, ANON))?.id).toBe(S_ANON);
    expect(await getOwnedSimulationRow(db, S_A_ORG, ANON)).toBeNull();
  });

  it("3: delete is write-gated (viewer and other org delete nothing) and returns the r2Key", async () => {
    const viewer = await deleteSimulation(db, S_A_ORG, SCOPE_V_VIEWER());
    expect(viewer).toEqual({ deleted: false, r2Key: null });
    expect(rows(`SELECT id FROM hybrid_simulations WHERE id = ${lit(S_A_ORG)}`)).toHaveLength(1);

    const other = await deleteSimulation(db, S_A_ORG, SCOPE_C_OTHER());
    expect(other.deleted).toBe(false);
    expect(rows(`SELECT id FROM hybrid_simulations WHERE id = ${lit(S_A_ORG)}`)).toHaveLength(1);

    const teammate = await deleteSimulation(db, S_A_ORG, SCOPE_B_TEAM());
    expect(teammate.deleted).toBe(true);
    expect(teammate.r2Key).toBe(`simulations/${S_A_ORG}.json.gz`);
    expect(rows(`SELECT id FROM hybrid_simulations WHERE id = ${lit(S_A_ORG)}`)).toHaveLength(0);

    const creator = await deleteSimulation(db, S_A_PERS, U_A);
    expect(creator.deleted).toBe(true);
  });

  it("4: create stamps the acting org, falls back to the trigger's personal org, keeps anonymous NULL", async () => {
    const orgId = await createSimulation(db, params(U_A), "org_kereru");
    expect(scalar(`SELECT org_id AS v FROM hybrid_simulations WHERE id = ${lit(orgId)}`)).toBe(
      "org_kereru",
    );

    const personalId = await createSimulation(db, params(U_A));
    expect(
      scalar(`SELECT org_id AS v FROM hybrid_simulations WHERE id = ${lit(personalId)}`),
    ).toBe(`org_u_${U_A}`);

    const anonId = await createSimulation(db, params(ANON));
    expect(scalar(`SELECT org_id AS v FROM hybrid_simulations WHERE id = ${lit(anonId)}`)).toBeNull();
  });

  it("5: findByProjectContextId returns the org's rows on that project only", async () => {
    const ids = (await findByProjectContextId(db, P_A, SCOPE_B_TEAM())).map((row) => row.id);
    expect(ids).toEqual([S_A_ORG]);
    // The other org sees only its own row on the same project, never A's.
    expect((await findByProjectContextId(db, P_A, SCOPE_C_OTHER())).map((row) => row.id)).toEqual([
      S_C_OTHER,
    ]);
    expect((await findByProjectContextId(db, P_A, U_A)).map((row) => row.id)).toEqual(
      expect.arrayContaining([S_A_ORG, S_A_PERS]),
    );
  });
});
