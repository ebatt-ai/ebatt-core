/**
 * EBATT-785: listRfqRecipients reads the rows submit wrote (rfq_invitations ∪
 * quote_request_manufacturers) and never re-runs matching.
 *
 * Mock D1: `prepare` → `bind` → `all`. The live read on workerd is RA-785d/e
 * (`scripts/verify-ebatt-785-rfq-sent-to.ts`).
 */
import { describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { listRfqRecipients } from "@/lib/quotes/recipients";

const RFQ = "rfq-785";

interface MockDb {
  db: D1Database;
  prepare: ReturnType<typeof vi.fn>;
  bind: ReturnType<typeof vi.fn>;
  all: ReturnType<typeof vi.fn>;
}

function mockDb(all: () => Promise<unknown>): MockDb {
  const allFn = vi.fn(all);
  const bind = vi.fn((..._values: unknown[]) => ({ all: allFn }));
  const prepare = vi.fn((_sql: string) => ({ bind }));
  return { db: { prepare } as unknown as D1Database, prepare, bind, all: allFn };
}

function sqlOf(m: MockDb): string {
  return String(m.prepare.mock.calls[0]?.[0]);
}

describe("EBATT-785 — listRfqRecipients", () => {
  it("1: should bind the RFQ id once and read both rfq_invitations and quote_request_manufacturers", async () => {
    const m = mockDb(async () => ({ results: [], success: true }));
    await listRfqRecipients(m.db, RFQ);

    expect(m.prepare).toHaveBeenCalledTimes(1);
    expect(m.bind).toHaveBeenCalledTimes(1);
    expect(m.bind).toHaveBeenCalledWith(RFQ);
    const sql = sqlOf(m);
    expect(sql).toContain("FROM rfq_invitations i");
    expect(sql).toContain("FROM quote_request_manufacturers qrm");
    expect(sql).toContain("UNION ALL");
    // Amendment 7: the invitation branch exposes the invitation row id, not the invitee org id.
    expect(sql).toContain("i.id AS id");
    expect(sql).not.toContain("invitee_org_id AS id");
  });

  it("2: should read nothing matching reads, so matching is not re-run", async () => {
    const m = mockDb(async () => ({ results: [], success: true }));
    await listRfqRecipients(m.db, RFQ);

    const sql = sqlOf(m);
    expect(sql).not.toContain("manufacturer_profiles");
    expect(sql).not.toContain("accepts_rfq");
    expect(sql).not.toContain("profile_status");
  });

  it("3: should map an invitation row and a manufacturer row to { kind, id, name } in D1's order", async () => {
    const m = mockDb(async () => ({
      success: true,
      results: [
        { kind: "invitation", id: "inv-1", name: "Kereru Power" },
        { kind: "manufacturer", id: "42", name: "Acme Batteries" },
      ],
    }));

    await expect(listRfqRecipients(m.db, RFQ)).resolves.toEqual([
      { kind: "invitation", id: "inv-1", name: "Kereru Power" },
      { kind: "manufacturer", id: "42", name: "Acme Batteries" },
    ]);
  });

  it("4: should return [] when results is undefined", async () => {
    const m = mockDb(async () => ({ success: true }));
    await expect(listRfqRecipients(m.db, RFQ)).resolves.toEqual([]);
  });

  it("5: should let a D1 error propagate", async () => {
    const m = mockDb(async () => {
      throw new Error("D1_ERROR: no such table");
    });
    await expect(listRfqRecipients(m.db, RFQ)).rejects.toThrow("D1_ERROR: no such table");
  });
});
