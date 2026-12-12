/**
 * EBATT-681 (MT-P1B-S3) Sprint 2: RFQ accessors on the org-scope kernel, over real SQLite.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock of the
 * code under test: 0072's real `quote_requests` DDL plus migrations 0086, 0087 and 0093, so the
 * `quote_requests_default_org` trigger is live exactly as on D1. Covers spec §5 S2 tests 1–6, 8 and
 * 10; test 7 (viewer POST → 403) and test 9 (route attribution) live in rfq-org-routes.test.ts.
 *
 * Proves: create/list/get/update/submit/project-list resolve through projectScope; a `team` or
 * `all` member of the acting org sees the org's RFQs; an `own` member sees only their own; a viewer
 * reads but cannot write; another org is invisible; a string caller keeps the creator rule.
 * Does NOT prove the route wiring beyond what the sibling file covers, nor production D1 state.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  orgIdForInsert,
  projectScope,
  type ProjectScope,
} from "@/lib/data/project-scope";
import {
  createQuoteRequest,
  getQuoteRequestById,
  getQuoteRequests,
  getQuotesByProject,
  submitQuoteRequest,
  updateQuoteRequest,
} from "@/lib/quotes/queries";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

/** Migration 0072's real `quote_requests` DDL, renamed from the scratch table. */
const m72 = readFileSync(join(dir, "0072_quote-requests-source-type-codification.sql"), "utf-8");
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72
  .slice(ddlStart, ddlEnd)
  .replace("quote_requests_new", "quote_requests");

const U_A = "u_a";
const U_B = "u_b";
const U_D = "u_d";
const U_V = "u_v";
const U_C = "u_c";
const U_L = "u_l";

const P_A = "p_a";
const R_A = "ra681-rfq-a";
const R_PERS = "ra681-rfq-pers";
const R_OTHER = "ra681-rfq-other";
const R_SUBMITTED = "ra681-rfq-submitted";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

/** An ActorContext literal; the tests pass the scopes the route builds from these. */
function actor(
  orgId: string,
  kind: "business" | "operator" = "business",
  role: ActorContext["membershipRole"] = "member",
  access: ActorContext["projectAccess"] = "team",
): ActorContext {
  return {
    org: { id: orgId, slug: orgId, kind, name: orgId },
    membershipRole: role,
    projectAccess: access,
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: kind === "operator",
  };
}

const SCOPE_B_TEAM = (): ProjectScope => projectScope({ userId: U_B, actor: actor("org_kereru") });
const SCOPE_D_OWN = (): ProjectScope =>
  projectScope({ userId: U_D, actor: actor("org_kereru", "business", "member", "own") });
const SCOPE_V_VIEWER = (): ProjectScope =>
  projectScope({ userId: U_V, actor: actor("org_kereru", "business", "viewer", "team") });
const SCOPE_C_OTHER = (): ProjectScope =>
  projectScope({ userId: U_C, actor: actor("org_ra681_other", "business", "owner", "all") });
const SCOPE_A_ORG = (): ProjectScope =>
  projectScope({ userId: U_A, actor: actor("org_kereru") });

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
const count = (query: string): number => Number(rows(query)[0]?.n);
const scalar = (query: string): unknown => rows(query)[0]?.v;

/** Stub tables the migrations need, plus the real 0072 quote_requests DDL. */
function createStubs(): void {
  handle.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user',
      first_name TEXT,
      last_name TEXT,
      company_name TEXT
    );

    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);

    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT,
      vendor_type TEXT NOT NULL DEFAULT 'battery'
        CHECK (vendor_type IN ('battery', 'dc_system', 'both'))
    ) STRICT;

    CREATE TABLE manufacturer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
      regions_served TEXT NOT NULL DEFAULT '[]',
      chemistries_offered TEXT NOT NULL DEFAULT '[]',
      min_order_value_usd INTEGER,
      typical_lead_time_days INTEGER,
      accepts_rfq INTEGER NOT NULL DEFAULT 1,
      max_capacity_ah REAL,
      min_capacity_ah REAL,
      voltage_ranges TEXT DEFAULT '[]',
      certifications TEXT DEFAULT '[]',
      profile_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (profile_status IN ('pending', 'active', 'suspended')),
      notes TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      updated_at INTEGER DEFAULT (unixepoch())
    ) STRICT;

    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);

    -- Post-0091 shape: the 0093 trigger reads project_contexts.org_id.
    CREATE TABLE project_contexts (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      org_id TEXT REFERENCES organisations(id),
      project_code TEXT,
      created_at INTEGER DEFAULT (unixepoch())
    );

    -- Pre-0093 shape: the migration adds org_id to both.
    CREATE TABLE hybrid_simulations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_context_id TEXT,
      input_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER DEFAULT (unixepoch())
    ) STRICT;

    CREATE TABLE user_batteries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER DEFAULT (unixepoch())
    ) STRICT;

    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power'), ('ethospower', 'EthosPower');

    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role,
      first_name, last_name, company_name) VALUES
      ('${U_A}', 'ada@buyer866.invalid', 1, 'active', 'ebatt', 'user',
        'Ada', 'Lovelace', 'Analytical Engines Ltd'),
      ('${U_B}', 'b@example.test', 1, 'active', 'ebatt', 'user', NULL, NULL, NULL),
      ('${U_D}', 'd@example.test', 1, 'active', 'ebatt', 'user', NULL, NULL, NULL),
      ('${U_V}', 'v@example.test', 1, 'active', 'ebatt', 'user', NULL, NULL, NULL),
      ('${U_C}', 'c@example.test', 1, 'active', 'ebatt', 'user', NULL, NULL, NULL);
  `);
  handle.exec(quoteRequestsDdl);
  handle.exec(migration("quote-buyer-identity"));
  handle.exec(`
    CREATE TABLE quote_request_manufacturers (
      quote_request_id TEXT NOT NULL REFERENCES quote_requests(id),
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      sent_at INTEGER,
      viewed_at INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      decline_reason TEXT,
      created_at INTEGER DEFAULT (unixepoch()),
      PRIMARY KEY (quote_request_id, manufacturer_id)
    ) STRICT;
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec("INSERT INTO organisations (id, slug, kind, name) VALUES ('org_kereru', 'kereru', 'business', 'Kereru Power');");
  handle.exec(migration("rfq-invitations"));
  // A third org for the other-org scope (0086 seeds only the operator and the customer org).
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name)
      VALUES ('org_ra681_other', 'ra681-other', 'business', 'RA681 Other');
  `);
  handle.exec(migration("org-owned-rfqs-sims-batteries"));
  handle.exec(migration("quote-requests-standard-system"));

  // The two Kereru Power memberships the tests vary; 0086 gave every user a personal owner/all org.
  handle.exec(`
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      ('${U_A}', 'org_kereru', 'member', 'team', 0, 'signup'),
      ('${U_B}', 'org_kereru', 'member', 'team', 0, 'signup'),
      ('${U_D}', 'org_kereru', 'member', 'own', 0, 'signup'),
      ('${U_V}', 'org_kereru', 'viewer', 'team', 0, 'signup'),
      ('${U_C}', 'org_ra681_other', 'owner', 'all', 1, 'signup');
  `);

  // Rows under test. R_PERS is A's own personal-org RFQ; R_A and R_SUBMITTED are Kereru Power's.
  handle.exec(`
    INSERT INTO project_contexts (id, user_id, org_id, project_code)
      VALUES ('${P_A}', '${U_A}', 'org_kereru', 'ra681-project-a');
    INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status, project_id, org_id)
      VALUES
        ('${R_A}', '${U_A}', 'ra681-rfq-a', 'manual', 1, 'draft', '${P_A}', 'org_kereru'),
        ('${R_PERS}', '${U_A}', 'ra681-rfq-pers', 'manual', 1, 'draft', NULL, 'org_u_${U_A}'),
        ('${R_OTHER}', '${U_C}', 'ra681-rfq-other', 'manual', 1, 'draft', NULL, 'org_ra681_other'),
        ('${R_SUBMITTED}', '${U_B}', 'ra681-rfq-submitted', 'manual', 1, 'submitted', NULL, 'org_kereru');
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

describe("EBATT-681 Sprint 2 — RFQ accessors on the org rule", () => {
  it("1: create stamps the acting org; a string caller gets the trigger's personal org", async () => {
    const orgCreated = await createQuoteRequest(db, SCOPE_A_ORG(), {
      title: "ra681-created-org",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });
    expect(orgCreated.orgId).toBe("org_kereru");
    expect(
      scalar(`SELECT org_id AS v FROM quote_requests WHERE id = ${lit(orgCreated.id)}`),
    ).toBe("org_kereru");

    const stringCreated = await createQuoteRequest(db, U_A, {
      title: "ra681-created-string",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });
    expect(stringCreated.orgId).toBe(`org_u_${U_A}`);
    expect(
      scalar(`SELECT org_id AS v FROM quote_requests WHERE id = ${lit(stringCreated.id)}`),
    ).toBe(`org_u_${U_A}`);
  });

  it("2: getQuoteRequestById follows access: team watches, own does not, viewer reads, other org 404s", async () => {
    expect((await getQuoteRequestById(db, R_A, SCOPE_B_TEAM()))?.id).toBe(R_A);
    expect(await getQuoteRequestById(db, R_A, SCOPE_D_OWN())).toBeNull();
    expect((await getQuoteRequestById(db, R_A, SCOPE_V_VIEWER()))?.id).toBe(R_A);
    expect(await getQuoteRequestById(db, R_A, SCOPE_C_OTHER())).toBeNull();
    // String callers keep the creator rule: A sees A's rows, B sees none of them.
    expect((await getQuoteRequestById(db, R_A, U_A))?.id).toBe(R_A);
    expect(await getQuoteRequestById(db, R_A, U_B)).toBeNull();
    expect((await getQuoteRequestById(db, R_PERS, U_A))?.id).toBe(R_PERS);
  });

  it("3: getQuoteRequests lists the org's rows minus the personal org, with filters and total", async () => {
    const teammate = await getQuoteRequests(db, SCOPE_B_TEAM(), { page: 1, limit: 20 });
    const teammateIds = teammate.quotes.map((q) => q.id);
    expect(teammateIds).toContain(R_A);
    expect(teammateIds).toContain(R_SUBMITTED);
    expect(teammateIds).not.toContain(R_PERS);
    expect(teammateIds).not.toContain(R_OTHER);
    expect(teammate.pagination.total).toBe(teammate.quotes.length);

    const own = await getQuoteRequests(db, SCOPE_D_OWN(), { page: 1, limit: 20 });
    expect(own.quotes.map((q) => q.id)).not.toContain(R_A);

    const draftOnly = await getQuoteRequests(db, SCOPE_B_TEAM(), {
      page: 1,
      limit: 20,
      status: "draft",
    });
    expect(draftOnly.quotes.map((q) => q.id)).toContain(R_A);
    expect(draftOnly.quotes.map((q) => q.id)).not.toContain(R_SUBMITTED);
    expect(draftOnly.pagination.total).toBe(1);

    const byProject = await getQuoteRequests(db, SCOPE_B_TEAM(), {
      page: 1,
      limit: 20,
      projectId: P_A,
    });
    expect(byProject.quotes.map((q) => q.id)).toEqual([R_A]);

    const creator = await getQuoteRequests(db, U_A, { page: 1, limit: 20 });
    expect(creator.quotes.map((q) => q.id)).toEqual(
      expect.arrayContaining([R_A, R_PERS]),
    );
    expect(creator.quotes.map((q) => q.id)).not.toContain(R_SUBMITTED);
  });

  it("4: updateQuoteRequest lets a teammate edit a draft, refuses a viewer, keeps not_draft", async () => {
    const edited = await updateQuoteRequest(db, R_A, SCOPE_B_TEAM(), { title: "ra681-renamed" });
    expect(edited.error).toBeNull();
    expect(edited.quote?.title).toBe("ra681-renamed");
    expect(scalar(`SELECT title AS v FROM quote_requests WHERE id = ${lit(R_A)}`)).toBe(
      "ra681-renamed",
    );

    const viewer = await updateQuoteRequest(db, R_A, SCOPE_V_VIEWER(), { title: "ra681-viewer" });
    expect(viewer).toEqual({ quote: null, error: "not_found" });
    expect(scalar(`SELECT title AS v FROM quote_requests WHERE id = ${lit(R_A)}`)).toBe(
      "ra681-renamed",
    );

    const notDraft = await updateQuoteRequest(db, R_SUBMITTED, SCOPE_B_TEAM(), {
      title: "ra681-should-not-land",
    });
    expect(notDraft).toEqual({ quote: null, error: "not_draft" });

    const emptySet = await updateQuoteRequest(db, R_A, SCOPE_B_TEAM(), {});
    expect(emptySet.error).toBeNull();
    expect(emptySet.quote?.id).toBe(R_A);
  });

  it("5: submit refuses a viewer and succeeds for a teammate; attribution stands", async () => {
    const draft = await createQuoteRequest(db, SCOPE_A_ORG(), {
      title: "ra681-submit",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });

    const viewer = await submitQuoteRequest(db, draft.id, SCOPE_V_VIEWER());
    expect(viewer).toEqual({ result: null, error: "not_found" });
    expect(scalar(`SELECT status AS v FROM quote_requests WHERE id = ${lit(draft.id)}`)).toBe(
      "draft",
    );

    const teammate = await submitQuoteRequest(db, draft.id, SCOPE_B_TEAM());
    expect(teammate.error).toBeNull();
    expect(scalar(`SELECT status AS v FROM quote_requests WHERE id = ${lit(draft.id)}`)).toBe(
      "submitted",
    );
    // Creator scope sentence: orgIdForInsert is null, so COALESCE keeps the trigger's org.
    expect(orgIdForInsert(U_A)).toBeNull();
    // An operator-staff scope resolves to the personal org, never org_ebatt (A2).
    const staffScope = projectScope({
      userId: U_A,
      actor: actor("org_ebatt", "operator", "owner", "all"),
    });
    expect(orgIdForInsert(staffScope)).toBe(`org_u_${U_A}`);

    const personal = await createQuoteRequest(db, staffScope, {
      title: "ra681-staff",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });
    expect(personal.orgId).toBe(`org_u_${U_A}`);
    await submitQuoteRequest(db, personal.id, staffScope, undefined, undefined, {
      orgId: orgIdForInsert(staffScope),
      routing: {
        mode: "platform",
        inviteeOrgId: null,
        reason: null,
        siteOwnerName: null,
        publisherName: null,
      },
    });
    expect(
      scalar(`SELECT org_id AS v FROM quote_requests WHERE id = ${lit(personal.id)}`),
    ).toBe(`org_u_${U_A}`);
  });

  it("6: getQuotesByProject follows the scope", async () => {
    const teammate = await getQuotesByProject(db, P_A, SCOPE_B_TEAM());
    expect(teammate.map((q) => q.id)).toEqual([R_A]);

    expect(await getQuotesByProject(db, P_A, SCOPE_C_OTHER())).toEqual([]);
    expect(await getQuotesByProject(db, P_A, SCOPE_D_OWN())).toEqual([]);
    expect((await getQuotesByProject(db, P_A, U_A)).map((q) => q.id)).toEqual([R_A]);
  });

  it("8: a string caller binds exactly (quoteId, userId) and keeps (qr.user_id = ?)", async () => {
    const calls: { sql: string; binds: unknown[] }[] = [];
    const mockDb = {
      prepare: (sql: string) => {
        const statement = {
          bind: (...binds: unknown[]) => {
            calls.push({ sql, binds });
            return statement;
          },
          first: async () => null,
          all: async () => ({ results: [], success: true, meta: {} }),
          run: async () => ({ results: [], success: true, meta: {} }),
        };
        return statement;
      },
    } as unknown as D1Database;

    expect(await getQuoteRequestById(mockDb, "quote-1", U_A)).toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("(qr.user_id = ?)");
    expect(calls[0].binds).toEqual(["quote-1", U_A]);
  });

  it("10: RA-681i — a user with no personal org keeps org_id NULL and the creator still reads it", async () => {
    // Created after 0086, so no personal org exists for this user (as in the probe).
    handle.exec(`INSERT INTO users (id, email) VALUES ('${U_L}', 'l@example.test');`);
    expect(count(`SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id = '${U_L}'`)).toBe(0);

    const created = await createQuoteRequest(db, U_L, {
      title: "ra681-rfq-l",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });
    expect(created.orgId).toBeNull();
    expect(scalar(`SELECT org_id AS v FROM quote_requests WHERE id = ${lit(created.id)}`)).toBeNull();

    expect((await getQuoteRequestById(db, created.id, U_L))?.id).toBe(created.id);
  });
});

describe("A11 — re-point sets the project's org", () => {
  const P_PBX = "ra681-p-pbx";
  const P_NULLORG = "ra681-p-nullorg";

  beforeEach(() => {
    // The projects the A11 re-point targets: one Kereru Power project, one with no org at all.
    handle.exec(`
      INSERT INTO project_contexts (id, user_id, org_id, project_code) VALUES
        ('${P_PBX}', '${U_A}', 'org_kereru', 'ra681-p-pbx'),
        ('${P_NULLORG}', '${U_A}', NULL, 'ra681-p-nullorg');
    `);
  });

  it("9: a creator-scope re-point moves the RFQ into the project's org", async () => {
    const result = await updateQuoteRequest(db, R_PERS, U_A, { projectId: P_PBX });

    expect(result.error).toBeNull();
    const row = rows(
      `SELECT project_id, org_id FROM quote_requests WHERE id = ${lit(R_PERS)}`,
    )[0];
    expect(row.project_id).toBe(P_PBX);
    expect(row.org_id).toBe("org_kereru");
  });

  it("10: a re-point to a project with no org keeps the existing org_id", async () => {
    await updateQuoteRequest(db, R_PERS, U_A, { projectId: P_NULLORG });

    const row = rows(
      `SELECT project_id, org_id FROM quote_requests WHERE id = ${lit(R_PERS)}`,
    )[0];
    expect(row.project_id).toBe(P_NULLORG);
    expect(row.org_id).toBe(`org_u_${U_A}`);
  });

  it("11: a detach (projectId null) keeps org_id and clears project_id", async () => {
    await updateQuoteRequest(db, R_A, SCOPE_B_TEAM(), { projectId: null });

    const row = rows(`SELECT project_id, org_id FROM quote_requests WHERE id = ${lit(R_A)}`)[0];
    expect(row.project_id).toBeNull();
    expect(row.org_id).toBe("org_kereru");
  });

  it("12: a team-scope re-point within the same org is a no-op re-stamp", async () => {
    const result = await updateQuoteRequest(db, R_A, SCOPE_B_TEAM(), { projectId: P_PBX });

    expect(result.error).toBeNull();
    const row = rows(`SELECT project_id, org_id FROM quote_requests WHERE id = ${lit(R_A)}`)[0];
    expect(row.project_id).toBe(P_PBX);
    expect(row.org_id).toBe("org_kereru");
  });
});

describe("EBATT-866 Sprint 1 — submit snapshots the buyer's public identity", () => {
  it("S1: stores the user's name and company, never the email or user id", async () => {
    const draft = await createQuoteRequest(db, SCOPE_A_ORG(), {
      title: "ra866-snapshot",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });

    const outcome = await submitQuoteRequest(db, draft.id, SCOPE_B_TEAM());
    expect(outcome.error).toBeNull();

    const row = rows(
      `SELECT buyer_name, buyer_company FROM quote_requests WHERE id = ${lit(draft.id)}`,
    )[0];
    expect(row.buyer_name).toBe("Ada Lovelace");
    expect(row.buyer_company).toBe("Analytical Engines Ltd");
    expect(String(row.buyer_name)).not.toContain("ada@buyer866.invalid");
    expect(String(row.buyer_name)).not.toContain(U_A);
    expect(String(row.buyer_company)).not.toContain("ada@buyer866.invalid");
    expect(String(row.buyer_company)).not.toContain(U_A);
  });

  it("S2: empty names store NULL, and a value containing '@' stores NULL per field", async () => {
    handle.exec(`INSERT INTO users (id, email) VALUES ('u_no_names', 'n@example.test');`);
    const nameless = await createQuoteRequest(db, "u_no_names", {
      title: "ra866-no-names",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });
    expect((await submitQuoteRequest(db, nameless.id, "u_no_names")).error).toBeNull();

    const namelessRow = rows(
      `SELECT buyer_name, buyer_company FROM quote_requests WHERE id = ${lit(nameless.id)}`,
    )[0];
    expect(namelessRow.buyer_name).toBeNull();
    expect(namelessRow.buyer_company).toBeNull();

    handle.exec(
      `UPDATE users SET first_name = 'ada@x.invalid', last_name = '', company_name = 'a@b.test'
        WHERE id = '${U_A}';`,
    );
    const guarded = await createQuoteRequest(db, SCOPE_A_ORG(), {
      title: "ra866-at-guard",
      sourceType: "manual",
      quantity: 1,
      urgency: "standard",
    });
    expect((await submitQuoteRequest(db, guarded.id, SCOPE_B_TEAM())).error).toBeNull();

    const guardedRow = rows(
      `SELECT buyer_name, buyer_company FROM quote_requests WHERE id = ${lit(guarded.id)}`,
    )[0];
    expect(guardedRow.buyer_name).toBeNull();
    expect(guardedRow.buyer_company).toBeNull();
  });
});
