/**
 * EBATT-904 Sprint 1 — the migrations-built vendor fixture shared by the vendor suites.
 * Foreign keys are ON and parents are seeded first, so a production column rename fails
 * here rather than passing against the column-only `COUNT_DDL`.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createTestD1, openMigrationTestDb } from "./schema";

export const VENDOR_TARGET = "mu_ad_target";
export const VENDOR_PEER = "mu_ad_peer";
export const VENDOR_SOLE = "mu_ad_sole";
export const VENDOR_OTHER = "mu_ad_other";
export const VENDOR_TARGET_EMAIL = "vendor.target@example.test";
export const VENDOR_PEER_EMAIL = "vendor.peer@example.test";
export const VENDOR_SOLE_EMAIL = "vendor.sole@example.test";
export const VENDOR_OTHER_EMAIL = "vendor.other@example.test";

/** Every table the vendor fixture seeds; the snapshot case dumps exactly these. */
export const VENDOR_SEEDED_TABLES: readonly string[] = [
  "manufacturers", "manufacturer_profiles", "manufacturer_users", "manufacturer_sessions",
  "quote_requests", "quote_responses", "credits",
  "interview_cohorts", "interview_invitations", "interview_respondents",
  "interview_responses", "interview_answers", "interview_messages", "interview_reviews",
  "interview_verdicts", "interview_artefacts", "interview_consents",
  "account_deletions",
];

export interface VendorIds {
  manufacturer1: number;
  manufacturer2: number;
  invitation: string;
  response: string;
  respondent: string;
  otherRespondent: string;
}

export interface VendorFixture {
  sqlite: SqliteDb;
  db: D1Database;
  ids: VendorIds;
}

type RunResult = { changes: number | bigint; lastInsertRowid: number | bigint };

/** Runs one bound statement and returns node:sqlite's run result (the local type omits `run`). */
export function runGet(sqlite: SqliteDb, sql: string, ...args: unknown[]): RunResult {
  const statement = sqlite.prepare(sql) as unknown as {
    run(...values: unknown[]): RunResult;
  };
  return statement.run(...args);
}

/** Runs one bound statement and ignores the result. */
export function run(sqlite: SqliteDb, sql: string, ...args: unknown[]): void {
  runGet(sqlite, sql, ...args);
}

const insertManufacturer = (sqlite: SqliteDb, name: string): number =>
  Number(runGet(sqlite, "INSERT INTO manufacturers (name) VALUES (?1)", name).lastInsertRowid);

/** Seeds the complete vendor fixture up front: nothing is inserted after a preview. */
export function seedVendorFixture(sqlite: SqliteDb): VendorIds {
  const manufacturer1 = insertManufacturer(sqlite, "AD Vendor Fixture One");
  const manufacturer2 = insertManufacturer(sqlite, "AD Vendor Fixture Two");

  for (const manufacturerId of [manufacturer1, manufacturer2]) {
    run(
      sqlite,
      "INSERT INTO manufacturer_profiles (manufacturer_id) VALUES (?1)",
      manufacturerId,
    );
  }

  const insertVendorUser = (
    id: string, manufacturerId: number, email: string, role: string, status = "active",
  ): void => {
    run(
      sqlite,
      `INSERT INTO manufacturer_users
         (id, manufacturer_id, email, first_name, last_name, role, account_status, created_at)
       VALUES (?1, ?2, ?3, 'Zelda', 'Quixote', ?4, ?5, 1767225600)`,
      id, manufacturerId, email, role, status,
    );
  };
  insertVendorUser(VENDOR_TARGET, manufacturer1, VENDOR_TARGET_EMAIL, "admin");
  insertVendorUser(VENDOR_PEER, manufacturer1, VENDOR_PEER_EMAIL, "admin");
  insertVendorUser(VENDOR_SOLE, manufacturer2, VENDOR_SOLE_EMAIL, "admin");
  insertVendorUser(VENDOR_OTHER, manufacturer1, VENDOR_OTHER_EMAIL, "sales_rep");

  for (const [sessionId, userId] of [
    ["ms_ad_target", VENDOR_TARGET],
    ["ms_ad_other", VENDOR_OTHER],
  ] as const) {
    run(
      sqlite,
      `INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at)
       VALUES (?1, ?2, 1893456000)`,
      sessionId, userId,
    );
  }

  run(
    sqlite,
    `INSERT INTO quote_requests (id, user_id, title, source_type, status)
     VALUES ('qr_ad_open', 'u_buyer_ad', 'Fixture RFQ', 'manual', 'sent')`,
  );
  const insertResponse = (
    id: string, manufacturerId: number, userId: string, status: string,
  ): void => {
    run(
      sqlite,
      `INSERT INTO quote_responses
         (id, quote_request_id, manufacturer_id, manufacturer_user_id, battery_snapshot_json,
          offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage,
          unit_price_amount, quantity_offered, lead_time_days, status)
       VALUES (?1, 'qr_ad_open', ?2, ?3, '{}', 'Fixture Model', 'VRLA', 100, 12, 1000, 1, 14, ?4)`,
      id, manufacturerId, userId, status,
    );
  };
  insertResponse("qres_ad_target_open", manufacturer1, VENDOR_TARGET, "submitted");
  insertResponse("qres_ad_target_closed", manufacturer1, VENDOR_TARGET, "accepted");
  insertResponse("qres_ad_sole_open", manufacturer2, VENDOR_SOLE, "submitted");

  run(
    sqlite,
    `INSERT INTO credits (user_id, credit_type, credits_granted, credits_remaining)
     VALUES (?1, 'purchased', 5, 5)`,
    String(manufacturer1),
  );

  run(
    sqlite,
    `INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
     VALUES ('icoh_ad_vendor', 'buyer', 'NS', 'Fixture cohort', 'u_op_ad')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_invitations
       (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
     VALUES ('inv_ad_vendor', 'icoh_ad_vendor', ?1, 'Test Vendor', 'Fixture One', 'buyer', 'sent', 'u_op_ad')`,
    VENDOR_TARGET_EMAIL,
  );
  run(
    sqlite,
    `INSERT INTO interview_respondents
       (id, invitation_id, cohort_id, source, manufacturer_user_id, email, person_name,
        organisation_name, channel_role)
     VALUES ('resp_ad_vendor', 'inv_ad_vendor', 'icoh_ad_vendor', 'vendor_registration',
             ?1, ?2, 'Test Vendor', 'Fixture One', 'buyer')`,
    VENDOR_TARGET, VENDOR_TARGET_EMAIL,
  );
  run(
    sqlite,
    `INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version)
     VALUES ('iresp_ad_vendor', 'resp_ad_vendor', 'NS', 'NS@1')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_answers
       (id, response_id, question_id, question_rev, disposition, source)
     VALUES ('ians_ad_vendor', 'iresp_ad_vendor', 'NS.01', 1, 'answered', 'form')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_messages (id, response_id, seq, role, content)
     VALUES ('imsg_ad_vendor', 'iresp_ad_vendor', 1, 'respondent', 'fixture answer')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_reviews (id, response_id, recorded_by)
     VALUES ('irev_ad_vendor', 'iresp_ad_vendor', 'u_op_ad')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_verdicts
       (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
     VALUES ('iver_ad_vendor', 'iresp_ad_vendor', 'H1', 'supported', 'fixture evidence', 'u_op_ad')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_artefacts
       (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256)
     VALUES ('iart_ad_vendor', 'resp_ad_vendor', 'iresp_ad_vendor',
             'interview-artefacts/resp_ad_vendor/iart_ad_vendor', 'fixture.pdf',
             'application/pdf', 1024, 'fixture-sha256')`,
  );
  run(
    sqlite,
    `INSERT INTO interview_consents
       (id, respondent_id, consent_text_version, modes_json, method)
     VALUES ('icon_ad_vendor', 'resp_ad_vendor', 'v1', '[]', 'verbal')`,
  );

  // The unrelated vendor: its own session and respondent must never be counted or touched.
  run(
    sqlite,
    `INSERT INTO interview_respondents
       (id, cohort_id, source, manufacturer_user_id, email, person_name)
     VALUES ('resp_ad_other', 'icoh_ad_vendor', 'vendor_registration', ?1, ?2, 'Other Vendor')`,
    VENDOR_OTHER, VENDOR_OTHER_EMAIL,
  );

  return {
    manufacturer1,
    manufacturer2,
    invitation: "inv_ad_vendor",
    response: "iresp_ad_vendor",
    respondent: "resp_ad_vendor",
    otherRespondent: "resp_ad_other",
  };
}

/** Opens the migrations-built schema with foreign keys ON and seeds the vendor fixture. */
export function openVendorFixture(): VendorFixture {
  const sqlite = openMigrationTestDb();
  sqlite.exec("PRAGMA foreign_keys = ON");
  const db = createTestD1(sqlite);
  const ids = seedVendorFixture(sqlite);
  return { sqlite, db, ids };
}
