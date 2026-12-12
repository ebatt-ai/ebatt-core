/**
 * EBATT-889 Sprint 2 — account lookup and sealed scope on real SQLite.
 * Proves: the lookup normalises and distinguishes found/not_found/ambiguous, S
 * excludes every guest-reachable personal project (including quote_requests),
 * a business project is never sealed, and W/L return only the target's rows.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { SEALED_PROJECTS_SQL, computeScope, findAccountByEmail } from "../scope";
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

const sealedIds = async (): Promise<string[]> => (await computeScope(db, accounts.user)).sealedProjectIds;

const addProject = (id: string, orgId: string | null, userId: string): void => {
  run(sqlite, "INSERT INTO project_contexts (id, org_id, user_id) VALUES (?1, ?2, ?3)", id, orgId, userId);
};

describe("EBATT-889 Sprint 2 — findAccountByEmail", () => {
  it("trims and lower-cases, returns one account with no email, and reports not_found", async () => {
    const found = await findAccountByEmail(db, "  TARGET@Example.Test  ");
    expect(found.kind).toBe("found");
    if (found.kind !== "found") return;
    expect(found.account).toEqual({
      id: accounts.user,
      role: "user",
      createdAt: "2026-01-01T00:00:00Z",
      status: "active",
    });
    expect(Object.keys(found.account)).not.toContain("email");

    expect(await findAccountByEmail(db, "nobody@example.test")).toEqual({ kind: "not_found" });
  });

  it("reports ambiguous for two rows that differ only by case", async () => {
    insertUser(sqlite, "u_dup_lower", "dup@example.test");
    insertUser(sqlite, "u_dup_upper", "DUP@example.test");
    expect(await findAccountByEmail(db, "dup@example.test")).toEqual({ kind: "ambiguous" });
  });
});

describe("EBATT-889 Sprint 2 — computeScope sealed set S", () => {
  it("seals a personal project with no guest record and excludes one with a thread", async () => {
    addProject("p_sealed", accounts.personalOrg, accounts.user);
    expect(await sealedIds()).toContain("p_sealed");

    run(sqlite, "INSERT INTO threads (id, project_id) VALUES ('t_1', 'p_sealed')");
    expect(await sealedIds()).not.toContain("p_sealed");
  });

  it("keeps a submitted quote request in trade, seals a draft with no child rows, and keeps a legacy NULL-org request in trade", async () => {
    addProject("p_qr_in_trade", accounts.personalOrg, accounts.user);
    addProject("p_qr_draft", accounts.personalOrg, accounts.user);
    addProject("p_qr_legacy", accounts.personalOrg, accounts.user);
    run(sqlite, "INSERT INTO quote_requests (id, project_id, org_id, status) VALUES ('qr_1', 'p_qr_in_trade', ?1, 'submitted')", accounts.personalOrg);
    run(sqlite, "INSERT INTO quote_requests (id, project_id, org_id, status) VALUES ('qr_2', 'p_qr_draft', ?1, 'draft')", accounts.personalOrg);
    run(sqlite, "INSERT INTO quote_requests (id, project_id, org_id, status) VALUES ('qr_3', 'p_qr_legacy', NULL, 'submitted')");

    const sealed = await sealedIds();
    expect(sealed).not.toContain("p_qr_in_trade");
    expect(sealed).toContain("p_qr_draft");
    expect(sealed).not.toContain("p_qr_legacy");
    // The org-scope predicate is load-bearing for both the guard and this partition.
    expect(SEALED_PROJECTS_SQL).toContain("qr.org_id = ?1 OR qr.org_id IS NULL");
  });

  it("never seals a business-organisation project", async () => {
    addProject("p_biz", accounts.businessOrg, accounts.user);
    expect(await sealedIds()).not.toContain("p_biz");
  });

  it("seals a legacy project with a NULL org owned by the target", async () => {
    addProject("p_legacy", null, accounts.user);
    expect(await sealedIds()).toContain("p_legacy");
  });
});

describe("EBATT-889 Sprint 2 — computeScope W and L", () => {
  it("returns only the target's project_workflows and workflows ids, sorted", async () => {
    run(sqlite, "INSERT INTO project_workflows (id, user_id) VALUES ('pw_b', ?1)", accounts.user);
    run(sqlite, "INSERT INTO project_workflows (id, user_id) VALUES ('pw_a', ?1)", accounts.user);
    run(sqlite, "INSERT INTO project_workflows (id, user_id) VALUES ('pw_other', ?1)", accounts.other);
    run(sqlite, "INSERT INTO workflows (id, user_id) VALUES ('w_b', ?1)", accounts.user);
    run(sqlite, "INSERT INTO workflows (id, user_id) VALUES ('w_a', ?1)", accounts.user);
    run(sqlite, "INSERT INTO workflows (id, user_id) VALUES ('w_other', ?1)", accounts.other);

    const scope = await computeScope(db, accounts.user);
    expect(scope.personalOrgId).toBe(accounts.personalOrg);
    expect(scope.legacyWorkflowIds).toEqual(["pw_a", "pw_b"]);
    expect(scope.legacyInstanceIds).toEqual(["w_a", "w_b"]);
  });
});
