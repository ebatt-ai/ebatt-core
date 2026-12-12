/**
 * EBATT-707 Sprint 1: src/lib/interviews/invitation-queries.ts over real SQLite (SPEC §5 Sprint 1
 * cases 1-6 and case 7's getInvitation half, plus case 7b's list half moved here from Sprint 2 by
 * amendment A7). Applies migration 0100 to `:memory:` through the in-test D1 adapter from
 * gate-queries.test.ts, which reports the engine's real `meta.changes`, so the partial unique index
 * and the JSON1 `json_each` batch INSERT run on a real engine.
 *
 * A7 moved `listInvitations` and the GET handler to Sprint 2 with the line cap; case 7b now asserts
 * the `created_at, rowid` order the list returns. The batch's own ordering is still asserted here
 * through `readByIds` (case 1). Proves: one statement writes the whole batch, a live address refuses
 * it before any write, the index race folds into `live_invitation_exists`, and revoked frees an
 * address while withdrawn keeps blocking it. Does NOT prove: the route's auth chain
 * (admin-interview-invitations-route).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  INVITATION_BATCH_MAX, createInvitations, getInvitation, listInvitations, revokeInvitation,
  type NewInvitation,
} from "@/lib/interviews/invitation-queries";

type Row = Record<string, unknown>;
type Meta = Record<string, unknown>;

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");

/** The migration by suffix: an A1 renumber is a rename, not an edit to this file. */
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql0100 = migration("interview-capture-core");

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

interface RunLog { sql: string; args: unknown[] }

/**
 * D1Database-shaped adapter (prepare → bind → all/first/run) over node:sqlite. `beforeRun` lets a
 * case write a conflicting row immediately before a statement executes; `runs` records each
 * execution so a test can prove the batch is one INSERT with 3 bound parameters (D4, A8(a)).
 */
function adapter(
  handle: SqliteDb, beforeRun: (sql: string) => void,
): { db: D1Database; runs: RunLog[] } {
  const runs: RunLog[] = [];
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => ((args = bindable(values)), statement),
      all: async () => ({ results: widened.all(...args), success: true, meta: emptyMeta() }),
      first: async () => widened.all(...args)[0] ?? null,
      run: async () => {
        beforeRun(query);
        runs.push({ sql: query, args });
        const { changes } = widened.run(...args);
        return { results: [], success: true, meta: emptyMeta(Number(changes)) };
      },
    };
    return statement;
  };
  return { db: { prepare } as unknown as D1Database, runs };
}

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];
let beforeRun: (sql: string) => void;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql0100);
  beforeRun = () => {};
  const built = adapter(db, (sql) => beforeRun(sql));
  d1 = built.db;
  runs = built.runs;
});

afterEach(() => {
  db.close();
});

/** Seeds a cohort directly so the invitations' cohort_id foreign key resolves. */
const seedCohort = (id: string, kind = "invited", guideId = "A4"): void => {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${id}', '${kind}', '${guideId}', 'Seeded ${id}', 'u-operator-1');
  `);
};

/** A live row for `email` in `cohortId` with the given status. */
const seedInvitation = (id: string, cohortId: string, email: string, status: string): void => {
  db.exec(`
    INSERT INTO interview_invitations (id, cohort_id, email, channel_role, status, created_by)
    VALUES ('${id}', '${cohortId}', '${email}', 'installer', '${status}', 'u-operator-1');
  `);
};

const rows = (emails: readonly string[], channelRole: NewInvitation["channelRole"] = "installer"): NewInvitation[] =>
  emails.map((email) => ({ email, personName: null, organisationName: null, channelRole }));

const countAll = async (): Promise<number> => {
  const row = await d1.prepare("SELECT COUNT(*) AS n FROM interview_invitations").first<{ n: number }>();
  return Number(row?.n ?? -1);
};

describe("invitation-queries (EBATT-707)", () => {
  it("1: creates 3 draft invitations and returns them in request order", async () => {
    seedCohort("icoh_inv_1");
    const outcome = await createInvitations(d1, "icoh_inv_1", [
      { email: "a@example.com", personName: "Alice", organisationName: "A Ltd", channelRole: "installer" },
      { email: "b@example.com", personName: null, organisationName: null, channelRole: "buyer" },
      { email: "c@example.com", personName: "Carol", organisationName: null, channelRole: "specifier" },
    ], "u-op-1");
    if (outcome.kind !== "created") throw new Error(`expected created, got ${outcome.kind}`);

    expect(outcome.invitations.map((invitation) => invitation.email)).toEqual([
      "a@example.com", "b@example.com", "c@example.com",
    ]);
    for (const invitation of outcome.invitations) {
      expect(invitation.id.startsWith("iinv_")).toBe(true);
      expect(invitation.status).toBe("draft");
      expect(invitation.sendAttempts).toBe(0);
      expect(invitation.gateConfirmationId).toBeNull();
      expect(invitation.createdBy).toBe("u-op-1");
    }
    expect(outcome.invitations[0].personName).toBe("Alice");
    expect(outcome.invitations[1].personName).toBeNull();
    expect(await countAll()).toBe(3);
  });

  it("2: an address live in another cohort refuses the whole batch", async () => {
    seedCohort("icoh_inv_2a");
    seedCohort("icoh_inv_2b");
    seedInvitation("iinv_live", "icoh_inv_2b", "taken@example.com", "sent");

    const outcome = await createInvitations(d1, "icoh_inv_2a", rows([
      "fresh@example.com", "taken@example.com",
    ]), "u-op-1");

    expect(outcome).toEqual({ kind: "live_invitation_exists", emails: ["taken@example.com"] });
    expect(await countAll()).toBe(1);
  });

  it("3: a revoked row frees its address", async () => {
    seedCohort("icoh_inv_3a");
    seedCohort("icoh_inv_3b");
    seedInvitation("iinv_revoked", "icoh_inv_3b", "recycled@example.com", "revoked");

    const outcome = await createInvitations(d1, "icoh_inv_3a", rows(["recycled@example.com"]), "u-op-1");

    if (outcome.kind !== "created") throw new Error(`expected created, got ${outcome.kind}`);
    expect(outcome.invitations[0].status).toBe("draft");
    expect(await countAll()).toBe(2);
  });

  it("4: a withdrawn row still blocks its address (do-not-recontact)", async () => {
    seedCohort("icoh_inv_4a");
    seedCohort("icoh_inv_4b");
    seedInvitation("iinv_withdrawn", "icoh_inv_4b", "gone@example.com", "withdrawn");

    const outcome = await createInvitations(d1, "icoh_inv_4a", rows(["gone@example.com"]), "u-op-1");

    expect(outcome).toEqual({ kind: "live_invitation_exists", emails: ["gone@example.com"] });
    expect(await countAll()).toBe(1);
  });

  it("5: a row that wins the unique index during the INSERT folds into live_invitation_exists", async () => {
    seedCohort("icoh_inv_5");
    let hookFired = 0;
    beforeRun = (sql) => {
      if (!sql.includes("INSERT INTO interview_invitations")) return;
      hookFired += 1;
      seedInvitation("iinv_raced", "icoh_inv_5", "raced@example.com", "draft");
    };

    const outcome = await createInvitations(d1, "icoh_inv_5", rows([
      "raced@example.com", "other@example.com",
    ]), "u-op-1");

    expect(outcome).toEqual({ kind: "live_invitation_exists", emails: ["raced@example.com"] });
    expect(hookFired).toBe(1);
    expect(runs.filter((run) => run.sql.includes("INSERT INTO interview_invitations"))).toHaveLength(1);
    expect(await countAll()).toBe(1);
    const survivor = await d1.prepare("SELECT id FROM interview_invitations").first<{ id: string }>();
    expect(survivor?.id).toBe("iinv_raced");
  });

  it("6: 50 rows are one INSERT with 3 bound parameters", async () => {
    seedCohort("icoh_inv_6");
    const emails = Array.from({ length: INVITATION_BATCH_MAX }, (_, index) => `batch-${index}@example.com`);
    expect(INVITATION_BATCH_MAX).toBe(50);

    const outcome = await createInvitations(d1, "icoh_inv_6", rows(emails), "u-op-1");

    if (outcome.kind !== "created") throw new Error(`expected created, got ${outcome.kind}`);
    expect(outcome.invitations).toHaveLength(50);
    expect(outcome.invitations.map((invitation) => invitation.email)).toEqual(emails);
    const inserts = runs.filter((run) => run.sql.includes("INSERT INTO interview_invitations"));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].args).toHaveLength(3);
    expect(JSON.parse(inserts[0].args[2] as string)).toHaveLength(50);
    expect(await countAll()).toBe(50);
  });

  it("7: getInvitation maps a known row and returns null for an unknown id", async () => {
    seedCohort("icoh_inv_7");
    const outcome = await createInvitations(d1, "icoh_inv_7", [
      { email: "mapped@example.com", personName: "Mapped", organisationName: "Org Ltd", channelRole: "oem_publisher" },
    ], "u-op-1");
    if (outcome.kind !== "created") throw new Error(`expected created, got ${outcome.kind}`);

    const invitation = await getInvitation(d1, outcome.invitations[0].id);
    expect(invitation).not.toBeNull();
    expect(invitation?.cohortId).toBe("icoh_inv_7");
    expect(invitation?.email).toBe("mapped@example.com");
    expect(invitation?.organisationName).toBe("Org Ltd");
    expect(invitation?.channelRole).toBe("oem_publisher");
    expect(invitation?.status).toBe("draft");
    expect(invitation?.sendAttempts).toBe(0);
    expect(invitation?.gateConfirmationId).toBeNull();
    expect(invitation?.firstOpenedAt).toBeNull();
    expect(await getInvitation(d1, "iinv_unknown")).toBeNull();
  });

  it("7b: listInvitations returns only the cohort's rows ordered by created_at, rowid", async () => {
    seedCohort("icoh_list_a");
    seedCohort("icoh_list_b");
    // Two rows share one second (a batch does); insertion order breaks the tie.
    db.exec(`
      INSERT INTO interview_invitations (id, cohort_id, email, channel_role, created_by, created_at)
      VALUES ('iinv_list_1', 'icoh_list_a', 'one@example.com', 'installer', 'u-op-1', '2026-11-14 10:00:00'),
             ('iinv_list_2', 'icoh_list_a', 'two@example.com', 'installer', 'u-op-1', '2026-11-14 10:00:00'),
             ('iinv_list_3', 'icoh_list_a', 'three@example.com', 'installer', 'u-op-1', '2026-11-14 09:00:00'),
             ('iinv_list_other', 'icoh_list_b', 'other@example.com', 'installer', 'u-op-1', '2026-11-14 08:00:00');
    `);

    const listed = await listInvitations(d1, "icoh_list_a");

    expect(listed.map((invitation) => invitation.id)).toEqual([
      "iinv_list_3", "iinv_list_1", "iinv_list_2",
    ]);
    expect(listed.every((invitation) => invitation.cohortId === "icoh_list_a")).toBe(true);
  });

  it("6a: every revocable status becomes revoked and keeps its send facts", async () => {
    seedCohort("icoh_rev_6a");
    const revocable = ["draft", "sending", "send_failed", "sent"] as const;
    for (const [index, status] of revocable.entries()) {
      seedInvitation(`iinv_rev_${status}`, "icoh_rev_6a", `rev-${index}@example.com`, status);
    }
    db.exec(`UPDATE interview_invitations SET send_attempts = 3, sent_at = '2026-11-14 09:00:00'
             WHERE id = 'iinv_rev_sent'`);

    for (const status of revocable) {
      const outcome = await revokeInvitation(d1, `iinv_rev_${status}`);
      if (outcome.kind !== "revoked") throw new Error(`expected revoked, got ${outcome.kind}`);
      expect(outcome.invitation.status).toBe("revoked");
      const reread = await getInvitation(d1, `iinv_rev_${status}`);
      expect(reread?.status).toBe("revoked");
    }
    const sentRow = await getInvitation(d1, "iinv_rev_sent");
    expect(sentRow?.sendAttempts).toBe(3);
    expect(sentRow?.sentAt).toBe("2026-11-14 09:00:00");
  });

  it("6b: revoked and withdrawn rows are not revocable and stay unchanged", async () => {
    seedCohort("icoh_rev_6b");
    seedInvitation("iinv_rev_revoked", "icoh_rev_6b", "already-revoked@example.com", "revoked");
    seedInvitation("iinv_rev_withdrawn", "icoh_rev_6b", "withdrawn@example.com", "withdrawn");

    for (const [id, status] of [
      ["iinv_rev_revoked", "revoked"], ["iinv_rev_withdrawn", "withdrawn"],
    ] as const) {
      const outcome = await revokeInvitation(d1, id);
      expect(outcome).toEqual({ kind: "not_revocable", status });
      expect((await getInvitation(d1, id))?.status).toBe(status);
    }
    expect(await countAll()).toBe(2);
  });

  it("6c: an unknown id is not_found and nothing is written", async () => {
    seedCohort("icoh_rev_6c");
    seedInvitation("iinv_rev_known", "icoh_rev_6c", "known@example.com", "draft");

    expect(await revokeInvitation(d1, "iinv_rev_unknown")).toEqual({ kind: "not_found" });
    expect(await countAll()).toBe(1);
    expect((await getInvitation(d1, "iinv_rev_known"))?.status).toBe("draft");
  });

  it("6d: a revocation frees the address for a new invitation", async () => {
    seedCohort("icoh_rev_6d_a");
    seedCohort("icoh_rev_6d_b");
    seedInvitation("iinv_rev_freed", "icoh_rev_6d_a", "freed@example.com", "sent");

    const revoked = await revokeInvitation(d1, "iinv_rev_freed");
    expect(revoked.kind).toBe("revoked");

    const outcome = await createInvitations(d1, "icoh_rev_6d_b", rows(["freed@example.com"]), "u-op-1");
    if (outcome.kind !== "created") throw new Error(`expected created, got ${outcome.kind}`);
    expect(outcome.invitations[0].status).toBe("draft");
    expect(outcome.invitations[0].cohortId).toBe("icoh_rev_6d_b");
  });

  it("6e: a successful revoke is one guarded UPDATE with the id as a bind parameter", async () => {
    seedCohort("icoh_rev_6e");
    seedInvitation("iinv_rev_guarded", "icoh_rev_6e", "guarded@example.com", "draft");
    runs.length = 0;

    await revokeInvitation(d1, "iinv_rev_guarded");

    const updates = runs.filter((run) => /UPDATE interview_invitations/.test(run.sql));
    expect(updates).toHaveLength(1);
    expect(updates[0].sql).not.toContain("iinv_rev_guarded");
    expect(updates[0].args[0]).toBe("iinv_rev_guarded");
    expect(updates[0].sql).toContain("status IN ('draft', 'sending', 'send_failed', 'sent')");
  });
});
