/**
 * EBATT-898 Sprint 2 — the ordered execute batch on the migrations-built schema with
 * foreign keys ON. Proves every §4.5 outcome, the sealed delete, the kept/scrubbed business
 * rows, the O controls, the claim and the idempotent second run (spec §5 Sprint 2 cases 1–13).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { verifyEventChainForUser } from "@/lib/doc-register/event-ledger";
import { loadInterviewTargets } from "../actions-delete";
import { buildDeletionBatch } from "../batch";
import { computeScope } from "../scope";
import type { DeletionOverrides } from "../types";
import { run } from "./schema";
import {
  BUSINESS_PROJECT, CONTROL_ROWS, SEALED_PROJECT, SEEDED_TABLES, TARGET,
  dumpTables, openDeletionFixture,
} from "./fixture";
import { P } from "./fixture-support";

const D = "ad_test";
const MAIL = "deleted-ad_test@deleted.invalid";
const EXECUTED_AT = "2026-12-05T00:00:00Z";
const DEFAULT_LOCATION =
  '{"country":null,"region":null,"lat":null,"lng":null,"altitudeM":null,"seismicZone":null}';

let sqlite: SqliteDb;
let db: D1Database;

beforeEach(async () => {
  const fixture = await openDeletionFixture();
  sqlite = fixture.sqlite;
  db = fixture.db;
  run(
    sqlite,
    `INSERT INTO account_deletions
       (id, subject_kind, subject_id, operator_user_id, status, counts_json, previewed_at)
     VALUES (?1, 'user', ?2, 'op_ad', 'previewed', '{}', '2026-12-05T00:00:00Z')`,
    D, TARGET,
  );
}, 60000);

afterEach(() => {
  sqlite?.close();
});

const read = (sql: string): Array<Record<string, unknown>> =>
  sqlite.prepare(sql).all().map((row) => ({ ...row }));

const row = (table: string, where: string): Record<string, unknown> | undefined =>
  read(`SELECT * FROM ${table} WHERE ${where}`)[0];

const without = (r: Record<string, unknown> | undefined, keys: readonly string[]) =>
  Object.fromEntries(Object.entries(r ?? {}).filter(([k]) => !keys.includes(k)));

type RunResult = { out: Array<{ results: unknown[] }>; claimIndex: number };

const runBatch = async (
  overrides: DeletionOverrides = { openOrder: false, unspentCredits: false },
): Promise<RunResult> => {
  const scope = await computeScope(db, TARGET);
  const targets = await loadInterviewTargets(db, TARGET);
  const batch = buildDeletionBatch(db, {
    scope, deletionId: D, interviewTargets: targets, executedAt: EXECUTED_AT, overrides,
  });
  const out = (await db.batch(batch.statements)) as unknown as Array<{ results: unknown[] }>;
  return { out, claimIndex: batch.claimIndex };
};

describe("EBATT-898 Sprint 2 — ordered batch", () => {
  it("tombstones the user and leaves every non-personal column unchanged (case 1)", async () => {
    const before = row("users", `id = '${TARGET}'`)!;
    await runBatch();
    const after = row("users", `id = '${TARGET}'`)!;
    expect(after.email).toBe(MAIL);
    expect(after.email_domain).toBe("deleted.invalid");
    expect(after.domain_type).toBe("disposable");
    expect(after.email_verified).toBe(0);
    for (const col of [
      "first_name", "last_name", "company_name", "signup_ip", "last_login_ip",
      "verification_token", "verification_expires",
    ]) {
      expect(after[col], col).toBeNull();
    }
    expect(after.account_status).toBe("deleted");
    for (const col of [
      "id", "role", "tenant_id", "signup_date", "created_at", "terms_version", "terms_accepted_at",
    ]) {
      expect(after[col], col).toEqual(before[col]);
    }
  }, 60000);

  it("applies each scrub/keep statement and leaves unlisted columns unchanged (case 2)", async () => {
    const targets: Array<{ table: string; where: string; changed: string[] }> = [
      { table: "atlas_promotions", where: "id = 'ap_ad'", changed: ["promoted_by_email"] },
      { table: "atlas_review_decisions", where: "decision_id = 'ard_ad'", changed: ["reviewer_email"] },
      { table: "expert_requests", where: "id = 'er_ad'", changed: ["question_body"] },
      { table: "hybrid_simulations", where: "id = 'hs_ad_kept'",
        changed: ["contact_email", "contact_name", "contact_company", "contact_phone", "project_workflow_id"] },
      { table: "lead_releases", where: "id = 'lr_ad'",
        changed: ["buyer_name", "buyer_company", "buyer_email", "buyer_address", "buyer_phone"] },
      { table: "quote_letters", where: "id = 'ql_ad'",
        changed: ["buyer_name", "buyer_company", "signatory_name", "buyer_email", "buyer_address", "buyer_phone"] },
      { table: "quote_requests", where: "id = 'qr_ad_business'", changed: ["buyer_name", "buyer_company"] },
      { table: "project_contexts", where: "id = 'pc_ad_exposed'", changed: ["name", "location_json"] },
      { table: "messages", where: "id = 'msg_ad_business'", changed: ["from_party_id"] },
      { table: "revision_events", where: "id = 're_ad_business_2'", changed: ["actor_id"] },
      { table: "rfi_responses", where: "id = 'rr_ad'", changed: ["responded_by_party_id"] },
      { table: "rfis", where: "id = 'rfi_ad'", changed: ["raised_by_party_id"] },
      { table: "transmittal_acks", where: "id = 'tra_ad'", changed: ["acked_by"] },
      { table: "transmittal_recipients", where: "id = 'trr_ad'", changed: ["party_id"] },
      { table: "statement_line_verdicts", where: "id = 'slv_ad'", changed: ["decided_by"] },
      { table: "statement_line_verdict_history", where: "id = 'slh_ad'", changed: ["decided_by"] },
      { table: "vendor_leads", where: "id = 'vl_ad'", changed: ["contact_details_json"] },
      { table: "usage_events", where: "id = 'ue_ad_p'", changed: ["user_id", "org_id"] },
      { table: "engineering_charges", where: "id = 'ec_ad'", changed: ["buyer_contact_email", "buyer_note"] },
      { table: "pdf_downloads", where: "id = 9801", changed: ["user_agent", "download_ip"] },
      { table: "design_review_orders", where: "id = 'dro_ad'", changed: ["notes"] },
      { table: "organisations", where: `id = '${P}'`,
        changed: ["name", "business_number", "country", "status"] },
      { table: "offers", where: "id = 'ofr_ad'", changed: ["status"] },
    ];
    const before = new Map(targets.map((t) => [t.table + t.where, row(t.table, t.where)]));

    await runBatch();

    for (const t of targets) {
      const after = row(t.table, t.where);
      expect(after, `${t.table} row is missing`).toBeTruthy();
      expect(without(after, t.changed), `${t.table} unlisted column changed`).toEqual(
        without(before.get(t.table + t.where), t.changed),
      );
    }

    expect(row("atlas_promotions", "id = 'ap_ad'")!.promoted_by_email).toBe(MAIL);
    expect(row("atlas_review_decisions", "decision_id = 'ard_ad'")!.reviewer_email).toBe(MAIL);
    expect(row("expert_requests", "id = 'er_ad'")!.question_body).toBe("[removed]");
    const hs = row("hybrid_simulations", "id = 'hs_ad_kept'")!;
    expect([hs.contact_email, hs.contact_name, hs.contact_company, hs.contact_phone]).toEqual(
      [null, null, null, null],
    );
    const lr = row("lead_releases", "id = 'lr_ad'")!;
    expect([lr.buyer_name, lr.buyer_company, lr.buyer_email, lr.buyer_address, lr.buyer_phone]).toEqual(
      ["Deleted account", "Deleted account", MAIL, null, null],
    );
    const ql = row("quote_letters", "id = 'ql_ad'")!;
    expect([ql.buyer_name, ql.buyer_company, ql.signatory_name, ql.buyer_email, ql.buyer_address, ql.buyer_phone]).toEqual(
      ["Deleted account", "Deleted account", "Deleted account", MAIL, null, null],
    );
    const qr = row("quote_requests", "id = 'qr_ad_business'")!;
    expect([qr.buyer_name, qr.buyer_company]).toEqual(["Deleted account", "Deleted account"]);
    const pc = row("project_contexts", "id = 'pc_ad_exposed'")!;
    expect(pc.name).toBe("Deleted project");
    expect(pc.location_json).toBe(DEFAULT_LOCATION);
    expect(row("messages", "id = 'msg_ad_business'")!.from_party_id).toBe(MAIL);
    expect(row("rfi_responses", "id = 'rr_ad'")!.responded_by_party_id).toBe(MAIL);
    expect(row("rfis", "id = 'rfi_ad'")!.raised_by_party_id).toBe(MAIL);
    expect(row("transmittal_acks", "id = 'tra_ad'")!.acked_by).toBe(MAIL);
    expect(row("transmittal_recipients", "id = 'trr_ad'")!.party_id).toBe(MAIL);
    expect(row("statement_line_verdicts", "id = 'slv_ad'")!.decided_by).toBe(`deleted:${D}`);
    expect(row("statement_line_verdict_history", "id = 'slh_ad'")!.decided_by).toBe(`deleted:${D}`);
    expect(row("vendor_leads", "id = 'vl_ad'")!.contact_details_json).toBeNull();
    const pUsage = row("usage_events", "id = 'ue_ad_p'")!;
    expect([pUsage.user_id, pUsage.org_id]).toEqual([null, null]);
    const ec = row("engineering_charges", "id = 'ec_ad'")!;
    expect([ec.buyer_contact_email, ec.buyer_note]).toEqual([null, null]);
    const pdf = row("pdf_downloads", "id = 9801")!;
    expect([pdf.user_agent, pdf.download_ip]).toEqual([null, null]);
    expect(row("design_review_orders", "id = 'dro_ad'")!.notes).toBeNull();
    const org = row("organisations", `id = '${P}'`)!;
    expect([org.name, org.business_number, org.country, org.status]).toEqual(
      ["Deleted account", null, null, "suspended"],
    );
    expect(row("offers", "id = 'ofr_ad'")!.status).toBe("withdrawn");
  }, 60000);

  it("keeps the seller-side letter and lead release (case 3)", async () => {
    await runBatch();
    const ql = row("quote_letters", "id = 'ql_ad_seller'")!;
    expect([ql.buyer_name, ql.buyer_company, ql.buyer_email, ql.buyer_address, ql.buyer_phone]).toEqual(
      ["Other Person", "O Company", "other@example.test", "2 Other St", "+222"],
    );
    const lr = row("lead_releases", "id = 'lr_ad_seller'")!;
    expect([lr.buyer_name, lr.buyer_company, lr.buyer_email, lr.buyer_address, lr.buyer_phone]).toEqual(
      ["Other Person", "O Company", "other@example.test", "2 Other St", "+222"],
    );
  }, 60000);

  it("nulls the user on every usage event and the P org id only (case 4)", async () => {
    const otherBefore = row("usage_events", "id = 'ue_o_ad'")!;
    await runBatch();
    const personal = row("usage_events", "id = 'ue_ad_p'")!;
    expect([personal.user_id, personal.org_id]).toEqual([null, null]);
    const business = row("usage_events", "id = 'ue_ad_b'")!;
    expect(business.user_id).toBeNull();
    expect(business.org_id).toBe("org_ad_business");
    expect(row("usage_events", "id = 'ue_o_ad'")).toEqual(otherBefore);
  }, 60000);

  it("keeps the business revision chain intact and hashes valid (case 5)", async () => {
    const before1 = row("revision_events", "id = 're_ad_business_1'")!;
    const before2 = row("revision_events", "id = 're_ad_business_2'")!;
    await runBatch();
    const after1 = row("revision_events", "id = 're_ad_business_1'")!;
    const after2 = row("revision_events", "id = 're_ad_business_2'")!;
    expect(after1.actor_id).toBe(TARGET);
    expect(after2.actor_id).toBe(MAIL);
    for (const col of ["payload", "event_hash", "prev_event_hash"]) {
      expect(after1[col], col).toEqual(before1[col]);
      expect(after2[col], col).toEqual(before2[col]);
    }
    const chain = await verifyEventChainForUser(db, "ebatt", BUSINESS_PROJECT, TARGET);
    expect(chain).toEqual({ valid: true, eventsChecked: 2 });
  }, 60000);

  it("deletes the sealed project's rows and detaches its purchase (case 6)", async () => {
    await runBatch();
    expect(read(`SELECT id FROM project_contexts WHERE id = '${SEALED_PROJECT}'`)).toHaveLength(0);
    for (const sql of [
      "SELECT id FROM doc_register WHERE id = 'dr_ad_sealed'",
      "SELECT id FROM doc_versions WHERE id = 'dv_ad_sealed'",
      "SELECT id FROM revision_events WHERE project_id = 'pc_ad_sealed'",
      "SELECT id FROM design_packages WHERE id = 'dp_ad_sealed'",
      "SELECT id FROM design_package_items WHERE id = 'dpi_ad_sealed'",
      "SELECT id FROM project_knowledge WHERE id = 'pk_ad_sealed'",
      "SELECT id FROM project_document_uploads WHERE id = 'pdu_ad_sealed'",
      "SELECT id FROM doc_extractions WHERE id = 'de_ad_sealed'",
      "SELECT upload_id FROM project_document_page_texts WHERE upload_id = 'pdu_ad_sealed'",
      "SELECT id FROM hybrid_simulations WHERE id = 'hs_ad_sealed'",
      "SELECT id FROM quote_requests WHERE id = 'qr_ad_sealed'",
    ]) {
      expect(read(sql), sql).toHaveLength(0);
    }
    const purchase = row("package_purchases", "id = 9101")!;
    expect(purchase.project_id).toBeNull();
  }, 60000);

  it("keeps the exposed project with the scrub values (case 7)", async () => {
    await runBatch();
    const exposed = row("project_contexts", "id = 'pc_ad_exposed'")!;
    expect(exposed).toBeTruthy();
    expect(exposed.name).toBe("Deleted project");
    expect(exposed.location_json).toBe(DEFAULT_LOCATION);
  }, 60000);

  it("suspends P, withdraws its offers and deletes only the target's memberships (case 8)", async () => {
    const businessOrgBefore = row("organisations", "id = 'org_ad_business'")!;
    const otherMemberships = read("SELECT * FROM memberships WHERE user_id = 'u_ad_other' ORDER BY org_id");
    await runBatch();
    const org = row("organisations", `id = '${P}'`)!;
    expect([org.name, org.status]).toEqual(["Deleted account", "suspended"]);
    expect(read("SELECT id FROM offers WHERE org_id = '" + P + "' AND status <> 'withdrawn'")).toHaveLength(0);
    expect(read("SELECT user_id FROM memberships WHERE user_id = '" + TARGET + "'")).toHaveLength(0);
    expect(row("organisations", "id = 'org_ad_business'")).toEqual(businessOrgBefore);
    expect(read("SELECT * FROM memberships WHERE user_id = 'u_ad_other' ORDER BY org_id")).toEqual(otherMemberships);
  }, 60000);

  it("claims the deletion row exactly once with the effective overrides (case 9)", async () => {
    const { out, claimIndex } = await runBatch({ openOrder: true, unspentCredits: false });
    expect(out[claimIndex].results).toHaveLength(1);
    const deletion = row("account_deletions", `id = '${D}'`)!;
    expect(deletion.status).toBe("d1_done");
    expect(deletion.executed_at).toBe(EXECUTED_AT);
    expect(deletion.override_open_order).toBe(1);
    expect(deletion.override_unspent_credits).toBe(0);
  }, 60000);

  it("changes nothing on a second run and returns no claim row (case 10)", async () => {
    await runBatch();
    const afterFirst = dumpTables(sqlite, SEEDED_TABLES);
    const { out, claimIndex } = await runBatch();
    expect(out[claimIndex].results).toHaveLength(0);
    expect(dumpTables(sqlite, SEEDED_TABLES)).toEqual(afterFirst);
  }, 120000);

  it("leaves every second-account control row unchanged (case 11)", async () => {
    const controlsBefore = CONTROL_ROWS.map(({ table, where }) => ({
      table,
      rows: read(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`),
    }));
    await runBatch();
    const controlsAfter = CONTROL_ROWS.map(({ table, where }) => ({
      table,
      rows: read(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`),
    }));
    expect(controlsAfter).toEqual(controlsBefore);
  }, 60000);

  it("scrubs only the engineering charge buyer columns and keeps both charges' records (case 13)", async () => {
    const chargeBefore = row("engineering_charges", "id = 'ec_ad'")!;
    const eventBefore = row("engineering_charge_events", "id = 'ece_ad'")!;
    const otherChargeBefore = row("engineering_charges", "id = 'ec_o_ad'")!;
    const otherEventBefore = row("engineering_charge_events", "id = 'ece_o_ad'")!;
    await runBatch();
    const charge = row("engineering_charges", "id = 'ec_ad'")!;
    expect([charge.buyer_contact_email, charge.buyer_note]).toEqual([null, null]);
    for (const col of [
      "status", "amount_minor", "currency", "vendor_terms", "waiver_note", "buyer_user_id", "rfq_id",
    ]) {
      expect(charge[col], col).toEqual(chargeBefore[col]);
    }
    expect(row("engineering_charge_events", "id = 'ece_ad'")).toEqual(eventBefore);
    expect(row("engineering_charges", "id = 'ec_o_ad'")).toEqual(otherChargeBefore);
    expect(row("engineering_charge_events", "id = 'ece_o_ad'")).toEqual(otherEventBefore);
  }, 60000);
});
