/**
 * EBATT-889 Sprint 2 — the six refusal checks on real SQLite.
 * Proves: a clean account has no refusals, each check fires on its own seed and
 * only then, the overridable pair comes from OVERRIDABLE_REFUSALS, and every
 * refusal that holds is returned in REFUSAL_CODES order.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { seedCatalogueReviewer } from "../../catalogue-review/__tests__/seed-reviewer";
import { collectRefusals } from "../refusals";
import { computeScope, findAccountByEmail } from "../scope";
import { OVERRIDABLE_REFUSALS, type Refusal, type TargetAccount } from "../types";
import { insertUser, openTestDb, run, seedAccounts, type TestAccounts } from "./schema";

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

const refusalsFor = async (email = "target@example.test"): Promise<Refusal[]> => {
  const lookup = await findAccountByEmail(db, email);
  if (lookup.kind !== "found") throw new Error(`fixture not found: ${lookup.kind}`);
  const scope = await computeScope(db, lookup.account.id);
  return collectRefusals(db, scope, lookup.account);
};

const codesFor = async (email?: string): Promise<string[]> => (await refusalsFor(email)).map((r) => r.code);

describe("EBATT-889 Sprint 2 — refusal checks", () => {
  it("returns no refusal for a clean account", async () => {
    expect(await refusalsFor()).toEqual([]);
  });

  it("fires staff for an admin or super_admin role, an org_ebatt membership, or a review", async () => {
    insertUser(sqlite, "u_admin", "admin@example.test", "admin");
    insertUser(sqlite, "u_super", "super@example.test", "super_admin");
    const admin = await refusalsFor("admin@example.test");
    expect(admin[0]).toEqual({
      code: "staff",
      overridable: false,
      detail: "account is operator staff or a catalogue reviewer",
    });
    expect(await codesFor("super@example.test")).toEqual(["staff"]);

    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, 'org_ebatt', 'member')", accounts.user);
    expect(await codesFor()).toEqual(["staff"]);

    run(sqlite, "DELETE FROM memberships");
    seedCatalogueReviewer(sqlite, accounts.user);
    expect(await codesFor()).toEqual(["staff"]);
  });

  it("fires already_deleted for a deleted account", async () => {
    insertUser(sqlite, "u_deleted", "deleted@example.test", "user", "deleted");
    expect(await codesFor("deleted@example.test")).toEqual(["already_deleted"]);
  });

  it("fires last_owner only for the sole owner of a multi-member business org", async () => {
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, ?2, 'owner')", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, ?2, 'member')", accounts.other, accounts.businessOrg);
    expect(await codesFor()).toEqual(["last_owner"]);

    run(sqlite, "UPDATE memberships SET role = 'owner' WHERE user_id = ?1 AND org_id = ?2", accounts.other, accounts.businessOrg);
    expect(await codesFor()).toEqual([]);
  });

  it("fires personal_org_in_trade when the personal org owns a tenant", async () => {
    run(sqlite, "INSERT INTO tenants (id, owner_org_id) VALUES ('tnt_1', ?1)", accounts.personalOrg);
    expect(await codesFor()).toEqual(["personal_org_in_trade"]);
  });

  it("fires an overridable open_paid_order for an open design-review order", async () => {
    run(sqlite, "INSERT INTO design_review_orders (id, project_context_id, user_id, status) VALUES ('dro_1', NULL, ?1, 'in_review')", accounts.user);
    const refusals = await refusalsFor();
    expect(refusals).toEqual([
      { code: "open_paid_order", overridable: true, detail: "account has an open paid design-review order" },
    ]);
  });

  it("fires an overridable unspent_credits only while a purchased credit is unexpired and positive", async () => {
    run(
      sqlite,
      "INSERT INTO credits (id, user_id, credit_type, credits_remaining, expiry_date) VALUES ('c_1', ?1, 'purchased', 1, NULL)",
      accounts.user,
    );
    const refusals = await refusalsFor();
    expect(refusals).toEqual([
      { code: "unspent_credits", overridable: true, detail: "account has unspent purchased credits" },
    ]);

    run(sqlite, "UPDATE credits SET expiry_date = '2020-01-01T00:00:00Z' WHERE id = 'c_1'");
    expect(await codesFor()).toEqual([]);
  });

  it("returns all holding refusals in REFUSAL_CODES order with overridable from OVERRIDABLE_REFUSALS", async () => {
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, 'org_ebatt', 'member')", accounts.user);
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, ?2, 'owner')", accounts.user, accounts.businessOrg);
    run(sqlite, "INSERT INTO memberships (user_id, org_id, role) VALUES (?1, ?2, 'member')", accounts.other, accounts.businessOrg);
    run(sqlite, "INSERT INTO tenants (id, owner_org_id) VALUES ('tnt_1', ?1)", accounts.personalOrg);
    run(sqlite, "INSERT INTO design_review_orders (id, project_context_id, user_id, status) VALUES ('dro_1', NULL, ?1, 'requested')", accounts.user);
    run(
      sqlite,
      "INSERT INTO credits (id, user_id, credit_type, credits_remaining, expiry_date) VALUES ('c_1', ?1, 'purchased', 2, NULL)",
      accounts.user,
    );

    const scope = await computeScope(db, accounts.user);
    const account: TargetAccount = { id: accounts.user, role: "user", createdAt: null, status: "deleted" };
    const refusals = await collectRefusals(db, scope, account);

    expect(refusals.map((r) => r.code)).toEqual([
      "staff", "already_deleted", "last_owner", "personal_org_in_trade",
      "open_paid_order", "unspent_credits",
    ]);
    for (const refusal of refusals) {
      expect(refusal.overridable).toBe(OVERRIDABLE_REFUSALS.has(refusal.code));
    }
  });
});
