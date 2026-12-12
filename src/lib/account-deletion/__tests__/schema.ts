/**
 * EBATT-889 Sprint 2 — shared test support for the scope and refusal suites.
 * Builds the minimal parent schema the module SQL reads (hand-written DDL, as
 * `src/lib/usage/__tests__/record.test.ts` does) and applies migration 0124.
 * Foreign keys are omitted: the SQLite adapter does not enable them.
 *
 * `createTestD1` is a small D1 double over `node:sqlite`. The shipped
 * `createSqliteD1` adapter runs every non-`RETURNING` statement through `run()`
 * inside `batch`, which discards SELECT rows, so `computeScope`'s read batch
 * would always be empty. This adapter keeps the same bind/first/all/batch shape
 * but returns rows for SELECT and WITH statements.
 */
import type {
  D1Database,
  D1ExecResult,
  D1PreparedStatement,
  D1Result,
} from "@/lib/cloudflare-types";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  execSqlOn,
  openSqlite,
  type SqliteDb,
} from "../../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../../../__tests__/interviews/helpers/sqlite-d1";

export interface TestAccounts {
  user: string;
  other: string;
  personalOrg: string;
  otherOrg: string;
  businessOrg: string;
}

const PARENT_DDL = `
  CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, role TEXT, created_at TEXT, account_status TEXT);
  CREATE TABLE organisations (id TEXT PRIMARY KEY, kind TEXT, personal_user_id TEXT);
  CREATE TABLE memberships (user_id TEXT, org_id TEXT, role TEXT);
  CREATE TABLE project_contexts (id TEXT PRIMARY KEY, org_id TEXT, user_id TEXT);
  CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT, created_by TEXT, settled_by TEXT);
  CREATE TABLE transmittals (id TEXT PRIMARY KEY, project_id TEXT, issued_by TEXT);
  CREATE TABLE rfis (id TEXT PRIMARY KEY, project_id TEXT, raised_by_party_id TEXT);
  CREATE TABLE expert_requests (id TEXT PRIMARY KEY, project_context_id TEXT, user_id TEXT, expert_user_id TEXT);
  CREATE TABLE quotes (id TEXT PRIMARY KEY, project_id TEXT, rfq_id TEXT, created_by TEXT, buyer_org_id TEXT);
  CREATE TABLE quote_requests (id TEXT PRIMARY KEY, project_id TEXT, org_id TEXT, status TEXT, user_id TEXT);
  CREATE TABLE quote_request_manufacturers (quote_request_id TEXT, manufacturer_id TEXT);
  CREATE TABLE quote_responses (id TEXT PRIMARY KEY, quote_request_id TEXT);
  CREATE TABLE rfq_invitations (id TEXT PRIMARY KEY, rfq_id TEXT);
  CREATE TABLE rfq_schedule_documents (id TEXT PRIMARY KEY, quote_request_id TEXT, created_by TEXT);
  CREATE TABLE design_review_orders (id TEXT PRIMARY KEY, project_context_id TEXT, user_id TEXT, status TEXT);
  CREATE TABLE project_workflows (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE workflows (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE catalogue_reviews (id TEXT PRIMARY KEY, reviewer_user_id TEXT);
  CREATE TABLE tenants (id TEXT PRIMARY KEY, owner_org_id TEXT);
  CREATE TABLE manufacturers (id TEXT PRIMARY KEY, org_id TEXT);
  CREATE TABLE products (id TEXT PRIMARY KEY, owner_org_id TEXT);
  CREATE TABLE brands (id TEXT PRIMARY KEY, publisher_org_id TEXT);
  CREATE TABLE dc_systems (id TEXT PRIMARY KEY, publisher_org_id TEXT);
  CREATE TABLE credits (id TEXT PRIMARY KEY, user_id TEXT, credit_type TEXT, credits_remaining REAL, expiry_date TEXT);
`;

/**
 * EBATT-889 Sprint 3 — the tables the count registry reads (plan §14.9).
 * Columns only: no FK, CHECK or default. Kept separate from PARENT_DDL so the
 * Sprint 2 fixture stays readable; `buildSchema` applies both.
 */
const COUNT_DDL = `
  CREATE TABLE ai_message_feedback (id TEXT PRIMARY KEY, user_id TEXT, thread_id TEXT);
  CREATE TABLE ai_messages (id TEXT PRIMARY KEY, thread_id TEXT);
  CREATE TABLE ai_thread_checkpoints (id TEXT PRIMARY KEY, thread_id TEXT);
  CREATE TABLE ai_threads (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE api_keys (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE api_usage_logs (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE approvals (id TEXT PRIMARY KEY, workflow_id TEXT);
  CREATE TABLE atlas_audit_log (log_id TEXT PRIMARY KEY, actor TEXT);
  CREATE TABLE atlas_manufacturer_curation (manufacturer_id TEXT PRIMARY KEY, tier_set_by TEXT);
  CREATE TABLE atlas_product_curation (atlas_product_id TEXT PRIMARY KEY, updated_by TEXT);
  CREATE TABLE atlas_product_discharge_rates (atlas_product_id TEXT, end_voltage_vpc REAL, duration_minutes REAL, entered_by TEXT);
  CREATE TABLE atlas_promotions (id TEXT PRIMARY KEY, promoted_by TEXT);
  CREATE TABLE atlas_review_decisions (decision_id TEXT PRIMARY KEY, reviewer_user_id TEXT);
  CREATE TABLE capability_grants (org_id TEXT, capability TEXT, granted_by TEXT);
  CREATE TABLE datasheet_extractions (id TEXT PRIMARY KEY, reviewed_by TEXT);
  CREATE TABLE design_packages (id TEXT PRIMARY KEY, project_id TEXT, created_by TEXT);
  CREATE TABLE design_package_items (id TEXT PRIMARY KEY, package_id TEXT);
  CREATE TABLE design_results (id TEXT PRIMARY KEY, workflow_id TEXT);
  CREATE TABLE doc_register (id TEXT PRIMARY KEY, project_id TEXT, user_id TEXT, org_id TEXT);
  CREATE TABLE doc_versions (id TEXT PRIMARY KEY, doc_id TEXT, user_id TEXT, approved_by TEXT, sha256 TEXT, r2_key TEXT);
  CREATE TABLE doc_extractions (id TEXT PRIMARY KEY, upload_id TEXT);
  CREATE TABLE hybrid_simulations (id TEXT PRIMARY KEY, user_id TEXT, project_context_id TEXT, org_id TEXT, r2_key TEXT);
  CREATE TABLE interview_answers (id TEXT PRIMARY KEY, response_id TEXT);
  CREATE TABLE interview_artefacts (id TEXT PRIMARY KEY, respondent_id TEXT, r2_key TEXT);
  CREATE TABLE interview_cohorts (id TEXT PRIMARY KEY, created_by TEXT);
  CREATE TABLE interview_consents (id TEXT PRIMARY KEY, respondent_id TEXT);
  CREATE TABLE interview_gate_confirmations (id TEXT PRIMARY KEY, confirmed_by TEXT, revoked_by TEXT);
  CREATE TABLE interview_invitations (id TEXT PRIMARY KEY, email TEXT);
  CREATE TABLE interview_messages (id TEXT PRIMARY KEY, response_id TEXT);
  CREATE TABLE interview_respondents (id TEXT PRIMARY KEY, user_id TEXT, invitation_id TEXT);
  CREATE TABLE interview_responses (id TEXT PRIMARY KEY, respondent_id TEXT);
  CREATE TABLE interview_reviews (id TEXT PRIMARY KEY, response_id TEXT);
  CREATE TABLE interview_verdicts (id TEXT PRIMARY KEY, response_id TEXT);
  CREATE TABLE lead_releases (id TEXT PRIMARY KEY, quote_id TEXT);
  CREATE TABLE messages (id TEXT PRIMARY KEY, thread_id TEXT, created_by TEXT, from_party_id TEXT);
  CREATE TABLE message_attachments (id TEXT PRIMARY KEY, message_id TEXT);
  CREATE TABLE offers (id TEXT PRIMARY KEY, org_id TEXT, created_by_user_id TEXT);
  CREATE TABLE org_invitations (id TEXT PRIMARY KEY, email TEXT);
  CREATE TABLE package_jobs (id TEXT PRIMARY KEY, project_id TEXT, r2_key TEXT);
  CREATE TABLE package_purchases (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE pdf_downloads (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE pending_cabinets (id TEXT PRIMARY KEY, submitted_by TEXT);
  CREATE TABLE phase_history (id TEXT PRIMARY KEY, workflow_id TEXT);
  CREATE TABLE project_document_uploads (id TEXT PRIMARY KEY, user_id TEXT, project_id TEXT, org_id TEXT, r2_key TEXT);
  CREATE TABLE project_document_page_texts (upload_id TEXT NOT NULL, page INTEGER NOT NULL, tenant_id TEXT NOT NULL, org_id TEXT, text TEXT NOT NULL, has_text_layer INTEGER NOT NULL, char_count INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (upload_id, page));
  CREATE TABLE project_knowledge (id TEXT PRIMARY KEY, project_id TEXT);
  CREATE TABLE projects (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE quote_letters (id TEXT PRIMARY KEY, quote_id TEXT);
  CREATE TABLE quote_lines (id TEXT PRIMARY KEY, quote_id TEXT);
  CREATE TABLE revision_events (id TEXT PRIMARY KEY, actor_id TEXT, project_id TEXT);
  CREATE TABLE rfi_links (id TEXT PRIMARY KEY, rfi_id TEXT);
  CREATE TABLE rfi_responses (id TEXT PRIMARY KEY, rfi_id TEXT, responded_by_party_id TEXT);
  CREATE TABLE statement_line_verdicts (id TEXT PRIMARY KEY, decided_by TEXT);
  CREATE TABLE statement_notices (id TEXT PRIMARY KEY, vendor_ref TEXT);
  CREATE TABLE transmittal_acks (id TEXT PRIMARY KEY, acked_by TEXT);
  CREATE TABLE transmittal_items (id TEXT PRIMARY KEY, transmittal_id TEXT);
  CREATE TABLE transmittal_recipients (id TEXT PRIMARY KEY, party_id TEXT);
  CREATE TABLE testimonials (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE usage_events (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE user_batteries (id TEXT PRIMARY KEY, user_id TEXT, org_id TEXT, datasheet_r2_key TEXT);
  CREATE TABLE user_datasheet_extractions (id TEXT PRIMARY KEY, user_id TEXT, r2_key TEXT);
  CREATE TABLE user_discharge_rates (id TEXT PRIMARY KEY, user_battery_id TEXT);
  CREATE TABLE user_sessions (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE vendor_leads (id TEXT PRIMARY KEY, user_id TEXT);
  CREATE TABLE statement_line_verdict_history (id TEXT PRIMARY KEY, decided_by TEXT);
  CREATE TABLE engineering_charges (id TEXT PRIMARY KEY, buyer_user_id TEXT, buyer_contact_email TEXT, buyer_note TEXT);
  CREATE TABLE engineering_charge_events (id TEXT PRIMARY KEY, actor_user_id TEXT);
  CREATE TABLE engineering_charge_defaults (site_id TEXT PRIMARY KEY, updated_by TEXT);
`;

/** Binds one statement through the subset `SqliteDb` declares (the local interface omits `run`). */
export function run(sqlite: SqliteDb, sql: string, ...args: unknown[]): void {
  (sqlite.prepare(sql) as unknown as { run: (...values: unknown[]) => unknown }).run(...args);
}

/** Applies the parent DDL and migration 0124 to an empty `:memory:` handle. */
export function buildSchema(sqlite: SqliteDb): void {
  sqlite.exec(PARENT_DDL);
  sqlite.exec(COUNT_DDL);
  sqlite.exec(migrationSql("account-deletions"));
}

export function insertUser(
  sqlite: SqliteDb,
  id: string,
  email: string,
  role = "user",
  status = "active",
): void {
  run(
    sqlite,
    "INSERT INTO users (id, email, role, created_at, account_status) VALUES (?1, ?2, ?3, ?4, ?5)",
    id,
    email,
    role,
    "2026-01-01T00:00:00Z",
    status,
  );
}

/** The deterministic fixture: one target, one unrelated control, their personal orgs, a business org. */
export function seedAccounts(sqlite: SqliteDb): TestAccounts {
  const accounts: TestAccounts = {
    user: "u_ad_target",
    other: "u_ad_other",
    personalOrg: "org_u_u_ad_target",
    otherOrg: "org_u_u_ad_other",
    businessOrg: "org_ad_business",
  };
  insertUser(sqlite, accounts.user, "target@example.test");
  insertUser(sqlite, accounts.other, "other@example.test");
  run(sqlite, "INSERT INTO organisations (id, kind, personal_user_id) VALUES (?1, 'personal', ?2)", accounts.personalOrg, accounts.user);
  run(sqlite, "INSERT INTO organisations (id, kind, personal_user_id) VALUES (?1, 'personal', ?2)", accounts.otherOrg, accounts.other);
  run(sqlite, "INSERT INTO organisations (id, kind, personal_user_id) VALUES (?1, 'business', NULL)", accounts.businessOrg);
  return accounts;
}

type Row = Record<string, unknown>;
type SqliteRunStatement = { all(...args: unknown[]): Row[]; run(...args: unknown[]): { changes: number | bigint } };
const EXECUTE = Symbol("account-deletion-test-d1-execute");
const READS_ROWS = /^\s*(?:--[^\n]*\n\s*)*(?:SELECT|WITH)\b|RETURNING\b/i;

type Result = { results: Row[]; changes: number };

const meta = (changes: number): D1Result["meta"] => ({
  duration: 0,
  size_after: 0,
  rows_read: 0,
  rows_written: changes,
  last_row_id: 0,
  changes,
});

/** A D1 double over `node:sqlite` whose `batch` returns rows for SELECT statements. */
export function createTestD1(sqlite: SqliteDb): D1Database {
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const execute = (): Result => {
      const statement = sqlite.prepare(sql) as unknown as SqliteRunStatement;
      if (READS_ROWS.test(sql)) {
        const results = statement.all(...args).map((row) => ({ ...row }));
        return { results, changes: results.length };
      }
      return { results: [], changes: Number(statement.run(...args).changes) };
    };
    const prepared = {
      bind: (...values: unknown[]) => {
        args = values;
        return prepared;
      },
      first: async <T = unknown>(colName?: string): Promise<T | null> => {
        const row = execute().results[0] ?? null;
        if (row === null) return null;
        return (colName === undefined ? row : row[colName]) as T;
      },
      all: async <T = unknown>(): Promise<D1Result<T[]>> => {
        const { results } = execute();
        return { results: results as T[], success: true, meta: meta(results.length) };
      },
      run: async (): Promise<D1Result> => {
        const { changes } = execute();
        return { success: true, meta: meta(changes) };
      },
      raw: async <T = unknown>(): Promise<T[]> =>
        execute().results.map((row) => Object.values(row) as unknown as T),
    };
    Object.defineProperty(prepared, EXECUTE, { value: execute, enumerable: false });
    return prepared as unknown as D1PreparedStatement;
  };

  return {
    prepare,
    dump: async (): Promise<ArrayBuffer> => new ArrayBuffer(0),
    exec: async (query: string): Promise<D1ExecResult> => {
      sqlite.exec(query);
      return { count: 0, duration: 0 };
    },
    batch: async <T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> => {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((statement) => {
          const { results, changes } = (statement as unknown as Record<symbol, () => Result>)[EXECUTE]();
          return { results: results as T, success: true, meta: meta(changes) };
        });
        sqlite.exec("COMMIT");
        return out;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

/** Opens an in-memory handle and returns both it and a batch-capable D1 double. */
export function openTestDb(): { sqlite: SqliteDb; db: D1Database } {
  const sqlite = openSqlite(":memory:");
  buildSchema(sqlite);
  return { sqlite, db: createTestD1(sqlite) };
}

/**
 * Opens an in-memory handle with every `migrations/*.sql` applied in filename order
 * (review finding 2). This is the schema production actually has: the column-only
 * `COUNT_DDL` above cannot catch a production rename, so the count suite runs there too.
 */
export function openMigrationTestDb(): SqliteDb {
  const sqlite = openSqlite(":memory:");
  const dir = join(process.cwd(), "migrations");
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) execSqlOn(sqlite, readFileSync(join(dir, file), "utf-8"));
  return sqlite;
}
