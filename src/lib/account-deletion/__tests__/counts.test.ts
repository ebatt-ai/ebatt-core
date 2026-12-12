/**
 * EBATT-889 Sprint 3 — the per-table count registry and the external-systems
 * checklist on real SQLite. Proves: every statement executes against the
 * column-only test schema (./schema COUNT_DDL) and against the migrations-built
 * schema, each count reaches only the target's rows, the dagger tables partition
 * into sealed-delete and kept-scrub halves, email-keyed counts read the email
 * back by id, and the registry census (88 tables / 102 specs).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { EXTERNAL_SYSTEMS_CHECKLIST } from "../checklist";
import { DELETE_COUNTS } from "../counts-delete";
import { KEEP_COUNTS } from "../counts-keep";
import { SCRUB_COUNTS } from "../counts-scrub";
import type { CountSpec } from "../types";
import {
  createTestD1,
  openMigrationTestDb,
  openTestDb,
  run,
  seedAccounts,
  type TestAccounts,
} from "./schema";

let sqlite: SqliteDb;
let db: D1Database;
let accounts: TestAccounts;

beforeEach(() => {
  const opened = openTestDb();
  sqlite = opened.sqlite;
  db = opened.db;
  accounts = seedAccounts(sqlite);
});

afterEach(() => {
  sqlite.close();
});

const ALL_COUNTS: readonly CountSpec[] = [...DELETE_COUNTS, ...SCRUB_COUNTS, ...KEEP_COUNTS];

/** Highest ?N in a statement; every statement uses numbered params only. */
const maxCountParam = (sql: string): number => {
  let max = 0;
  for (const m of sql.matchAll(/\?(\d+)/g)) max = Math.max(max, Number(m[1]));
  return max;
};

const bindValues = (sealed = "[]", w = "[]", l = "[]"): unknown[] => [
  accounts.user,
  accounts.personalOrg,
  sealed,
  w,
  l,
];

/** Runs one spec against a given D1 double with the `[U, P, S, W, L]` prefix its SQL references. */
const countWith = async (
  database: D1Database,
  spec: CountSpec,
  values: unknown[],
): Promise<number> => {
  const params = values.slice(0, maxCountParam(spec.sql));
  const result = await database.prepare(spec.sql).bind(...params).all<{ n: number }>();
  const row = result.results?.[0];
  return row ? Number(row.n) : Number.NaN;
};

const count = (spec: CountSpec, values: unknown[]): Promise<number> => countWith(db, spec, values);

const specFor = (table: string, outcome: CountSpec["outcome"]): CountSpec => {
  const spec = ALL_COUNTS.find((s) => s.table === table && s.outcome === outcome);
  if (!spec) throw new Error(`no ${outcome} spec for ${table}`);
  return spec;
};

describe("EBATT-889 Sprint 3 — every count spec executes", () => {
  it("runs all 102 statements against the column-only schema without a SQL error", async () => {
    for (const spec of ALL_COUNTS) {
      const rows = await count(spec, bindValues());
      expect(Number.isInteger(rows), `${spec.table}/${spec.outcome} returned ${rows}`).toBe(true);
    }
  });

  it("runs all 102 statements against the migrations-built schema without a SQL error", async () => {
    const migrated = openMigrationTestDb();
    try {
      const migratedDb = createTestD1(migrated);
      for (const spec of ALL_COUNTS) {
        const rows = await countWith(migratedDb, spec, bindValues());
        expect(Number.isInteger(rows), `${spec.table}/${spec.outcome} returned ${rows}`).toBe(true);
      }
    } finally {
      migrated.close();
    }
  }, 60_000);
});

describe("EBATT-889 Sprint 3 — a count reaches only the target's rows", () => {
  it("counts the target's api key and not an unrelated account's", async () => {
    run(sqlite, "INSERT INTO api_keys (id, user_id) VALUES ('k_target', ?1)", accounts.user);
    run(sqlite, "INSERT INTO api_keys (id, user_id) VALUES ('k_other', ?1)", accounts.other);
    expect(await count(specFor("api_keys", "delete"), bindValues())).toBe(1);
  });

  it("partitions a dagger table into sealed-delete and kept-scrub halves", async () => {
    run(sqlite, "INSERT INTO project_contexts (id, org_id, user_id) VALUES ('p_sealed', ?1, ?2)", accounts.personalOrg, accounts.user);
    run(sqlite, "INSERT INTO project_contexts (id, org_id, user_id) VALUES ('p_sealed_2', ?1, ?2)", accounts.personalOrg, accounts.user);
    run(sqlite, "INSERT INTO project_contexts (id, org_id, user_id) VALUES ('p_biz', ?1, ?2)", accounts.businessOrg, accounts.user);
    run(sqlite, "INSERT INTO design_packages (id, project_id, created_by) VALUES ('dp_sealed', 'p_sealed', ?1)", accounts.user);
    run(sqlite, "INSERT INTO design_packages (id, project_id, created_by) VALUES ('dp_sealed_2', 'p_sealed_2', ?1)", accounts.user);
    run(sqlite, "INSERT INTO design_packages (id, project_id, created_by) VALUES ('dp_biz', 'p_biz', ?1)", accounts.user);

    // Asymmetric halves (2 delete / 1 scrub) prove each half counts its own rows, not the other's.
    const sealed = JSON.stringify(["p_sealed", "p_sealed_2"]);
    expect(await count(specFor("design_packages", "delete"), bindValues(sealed))).toBe(2);
    expect(await count(specFor("design_packages", "scrub"), bindValues(sealed))).toBe(1);
  });

  it("partitions the page-text child table into sealed-delete and kept-scrub halves", async () => {
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, ?2, 'member')", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_sealed', ?1, 'p_sealed', ?2)", accounts.user, accounts.personalOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_kept', ?1, 'p_kept', ?2)", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_other', ?1, NULL, ?2)", accounts.other, accounts.otherOrg);
    for (const [uploadId, orgId] of [['pdu_sealed', accounts.personalOrg], ['pdu_kept', accounts.businessOrg], ['pdu_other', accounts.otherOrg], ['pdu_absent', null]] as const) {
      run(sqlite, "INSERT INTO project_document_page_texts (upload_id, page, tenant_id, org_id, text, has_text_layer, char_count, created_at) VALUES (?1, 1, 'ebatt', ?2, 'page', 1, 4, 1000)", uploadId, orgId);
    }
    const sealed = JSON.stringify(["p_sealed"]);
    expect(await count(specFor("project_document_page_texts", "delete"), bindValues(sealed))).toBe(1);
    expect(await count(specFor("project_document_page_texts", "scrub"), bindValues(sealed))).toBe(1);
  });

  it("covers NULL-project dagger rows in exactly one half when S is non-empty", async () => {
    // The target is a member of the business org, so TGT counts its business rows.
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, ?2, 'member')", accounts.user, accounts.businessOrg);
    const sealed = JSON.stringify(["p_sealed"]);

    // hybrid_simulations: three delete rows (sealed, personal NULL, orphan NULL) and two scrub rows
    // (business NULL project, kept business project). The other account's row is not target.
    run(sqlite, "INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id) VALUES ('h_sealed', ?1, 'p_sealed', ?2)", accounts.user, accounts.personalOrg);
    run(sqlite, "INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id) VALUES ('h_null_personal', ?1, NULL, ?2)", accounts.user, accounts.personalOrg);
    run(sqlite, "INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id) VALUES ('h_null_null', ?1, NULL, NULL)", accounts.user);
    run(sqlite, "INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id) VALUES ('h_null_business', ?1, NULL, ?2)", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id) VALUES ('h_kept', ?1, 'p_kept', ?2)", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO hybrid_simulations (id, user_id, project_context_id, org_id) VALUES ('h_other', ?1, NULL, ?2)", accounts.other, accounts.personalOrg);
    expect(await count(specFor("hybrid_simulations", "delete"), bindValues(sealed))).toBe(3);
    expect(await count(specFor("hybrid_simulations", "scrub"), bindValues(sealed))).toBe(2);

    // project_document_uploads: same five target rows; each upload gets one child extraction.
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_sealed', ?1, 'p_sealed', ?2)", accounts.user, accounts.personalOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_null_personal', ?1, NULL, ?2)", accounts.user, accounts.personalOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_null_null', ?1, NULL, NULL)", accounts.user);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_null_business', ?1, NULL, ?2)", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_kept', ?1, 'p_kept', ?2)", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO project_document_uploads (id, user_id, project_id, org_id) VALUES ('pdu_other', ?1, NULL, ?2)", accounts.other, accounts.personalOrg);
    for (const upload of ["pdu_sealed", "pdu_null_personal", "pdu_null_null", "pdu_null_business", "pdu_kept", "pdu_other"]) {
      run(sqlite, "INSERT INTO doc_extractions (id, upload_id) VALUES (?1, ?2)", `de_${upload}`, upload);
    }
    run(sqlite, "INSERT INTO doc_extractions (id, upload_id) VALUES ('de_orphan', 'pdu_absent')");

    const uploadDelete = await count(specFor("project_document_uploads", "delete"), bindValues(sealed));
    const uploadScrub = await count(specFor("project_document_uploads", "scrub"), bindValues(sealed));
    expect([uploadDelete, uploadScrub]).toEqual([3, 2]);
    // Each child follows its parent: one extraction per counted upload, no orphan counted.
    expect(await count(specFor("doc_extractions", "delete"), bindValues(sealed))).toBe(uploadDelete);
    expect(await count(specFor("doc_extractions", "scrub"), bindValues(sealed))).toBe(uploadScrub);
  });

  it("follows only the target's interview respondent through the interview tables", async () => {
    run(sqlite, "INSERT INTO interview_respondents (id, user_id, invitation_id) VALUES ('resp_t', ?1, NULL)", accounts.user);
    run(sqlite, "INSERT INTO interview_respondents (id, user_id, invitation_id) VALUES ('resp_o', ?1, NULL)", accounts.other);
    run(sqlite, "INSERT INTO interview_responses (id, respondent_id) VALUES ('ir_t', 'resp_t')");
    run(sqlite, "INSERT INTO interview_responses (id, respondent_id) VALUES ('ir_o', 'resp_o')");
    run(sqlite, "INSERT INTO interview_answers (id, response_id) VALUES ('ia_t', 'ir_t')");
    run(sqlite, "INSERT INTO interview_answers (id, response_id) VALUES ('ia_o', 'ir_o')");
    expect(await count(specFor("interview_answers", "delete"), bindValues())).toBe(1);
  });

  it("counts an org invitation by the target's email read back by id, not another account's", async () => {
    run(sqlite, "INSERT INTO org_invitations (id, email) VALUES ('oi_t', 'target@example.test')");
    run(sqlite, "INSERT INTO org_invitations (id, email) VALUES ('oi_o', 'other@example.test')");
    expect(await count(specFor("org_invitations", "delete"), bindValues())).toBe(1);
  });

  it("counts a package job by sealed project id as well as legacy workflow id (?3 OR ?4)", async () => {
    run(sqlite, "INSERT INTO package_jobs (id, project_id) VALUES ('pj_sealed', 'p_sealed')");
    run(sqlite, "INSERT INTO package_jobs (id, project_id) VALUES ('pj_w', 'pw_w')");
    run(sqlite, "INSERT INTO package_jobs (id, project_id) VALUES ('pj_unrelated', 'p_other')");
    const spec = specFor("package_jobs", "delete");
    expect(await count(spec, bindValues('["p_sealed"]', '["pw_w"]'))).toBe(2);
    expect(await count(spec, bindValues('["p_absent"]', '["pw_absent"]'))).toBe(0);
  });
});

describe("EBATT-889 Sprint 3 — external-systems checklist", () => {
  const KEYS = ["stripe", "erpnext", "listmonk", "n8n", "resend", "github", "anthropic", "turnstile", "calcom", "vendors", "unchecked"];

  it("has one fixed entry per plan §9 row, in order, with no data value", () => {
    expect(EXTERNAL_SYSTEMS_CHECKLIST).toHaveLength(11);
    expect(EXTERNAL_SYSTEMS_CHECKLIST.map((item) => item.key)).toEqual(KEYS);
    for (const item of EXTERNAL_SYSTEMS_CHECKLIST) {
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.action.length).toBeGreaterThan(0);
      expect(item.label).not.toContain("@");
      expect(item.action).not.toContain("@");
      expect(JSON.stringify(item)).not.toContain(accounts.user);
    }
  });
});

describe("EBATT-889 Sprint 3 — registry census", () => {
  const RA_DELETE_TABLES = [
    "ai_message_feedback", "ai_messages", "ai_thread_checkpoints", "ai_threads",
    "api_keys", "api_usage_logs", "approvals", "interview_answers",
    "interview_artefacts", "interview_consents", "interview_messages",
    "interview_responses", "interview_reviews", "interview_verdicts",
    "memberships", "org_invitations", "package_jobs", "phase_history",
    "project_workflows", "projects", "user_datasheet_extractions",
    "user_sessions", "testimonials", "workflows", "design_results",
  ];

  it("covers 88 distinct tables with 39 delete, 58 scrub and 5 keep specs", () => {
    expect(DELETE_COUNTS.length).toBe(39);
    expect(SCRUB_COUNTS.length).toBe(58);
    expect(KEEP_COUNTS.length).toBe(5);

    const tables = new Set(ALL_COUNTS.map((spec) => spec.table));
    expect(tables.size).toBe(88);

    const missing = RA_DELETE_TABLES.filter((table) => !DELETE_COUNTS.some((spec) => spec.table === table));
    expect(missing, `delete tables missing a spec: ${missing.join(", ")}`).toEqual([]);
    for (const table of RA_DELETE_TABLES) {
      expect(specFor(table, "delete").outcome).toBe("delete");
    }

    for (const spec of ALL_COUNTS) {
      expect(spec.sql, `${spec.table}/${spec.outcome} is not a SELECT`).toMatch(/^\s*SELECT\b/i);
    }
  });
});
