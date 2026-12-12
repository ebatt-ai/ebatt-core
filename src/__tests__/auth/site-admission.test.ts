/**
 * EBATT-651 (MT-P1A-S1) Sprint 4: the site-admission rule (ADR-044 rule 6) and its D1 read.
 *
 * Ports every case of the EBATT-618 rule test (src/__tests__/auth/tenant-access.test.ts, which
 * Sprint 5 deletes) to the new answer: users.role and the retired 0086 email-domain rule confer
 * nothing; membership of the site's owner org or of the operator org does.
 *
 * Proves: the pure predicate and that admitOnSite skips D1 on the home-site path, reads exactly
 * once otherwise, and propagates a read failure. Does NOT prove: the SQL itself (actor-facts.test.ts
 * runs it on real SQLite) or the getSession wiring (session-site-admission.test.ts).
 */
import { describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorFacts, MembershipFact } from "@/lib/orgs/types";
import { admitOnSite, canHoldSessionOnSite, type SiteAccount } from "@/lib/auth/site-admission";

const member = (id: string, kind: "business" | "personal" | "operator"): MembershipFact => ({
  org: { id, slug: id, kind, name: id },
  role: "member",
  projectAccess: "own",
  canSeeCost: false,
  capabilities: [],
});

const facts = (siteOwnerOrgId: string | null, memberships: MembershipFact[] = []): ActorFacts => ({
  siteOwnerOrgId,
  memberships,
});

const account = (homeTenantId: string, emailVerified = true, accountStatus = "active"): SiteAccount => ({
  homeTenantId, emailVerified, accountStatus,
});

const EPB = "org_kereru";
const EOPER = "org_ebatt";
const kereruMember = facts(EPB, [member(EPB, "business"), member("org_u_1", "personal")]);
const operatorMember = facts(EPB, [member(EOPER, "operator")]);

describe("canHoldSessionOnSite (EBATT-651 Sprint 4)", () => {
  it("should admit the home tenant even when unverified or suspended (unchanged)", () => {
    expect(canHoldSessionOnSite(account("ebatt", false, "suspended"), "ebatt", facts(null))).toBe(true);
  });

  it("should admit a non-home operator member", () => {
    expect(canHoldSessionOnSite(account("ebatt"), "kereru", operatorMember)).toBe(true);
  });

  it("should admit a non-home member of the site's owner org", () => {
    expect(canHoldSessionOnSite(account("ebatt"), "kereru", kereruMember)).toBe(true);
  });

  it("should refuse a non-home member of another org only", () => {
    const other = facts(EPB, [member("org_u_1", "personal")]);
    expect(canHoldSessionOnSite(account("ebatt"), "kereru", other)).toBe(false);
  });

  it("should refuse a non-home admin role with no membership (CROSS_TENANT_ROLES used to admit)", () => {
    // SiteAccount carries no users.role at all: the rule cannot read it.
    expect(canHoldSessionOnSite(account("ebatt"), "kereru", facts(EPB))).toBe(false);
  });

  it("should refuse a non-home verified @kereru.example account with no membership (the retired domain rule confers nothing)", () => {
    expect(canHoldSessionOnSite(account("ebatt", true, "active"), "kereru", facts(EPB))).toBe(false);
  });

  it("should refuse an unverified or non-active account even for an operator member", () => {
    expect(canHoldSessionOnSite(account("ebatt", false, "active"), "kereru", operatorMember)).toBe(false);
    expect(canHoldSessionOnSite(account("ebatt", true, "suspended"), "kereru", operatorMember)).toBe(false);
    expect(canHoldSessionOnSite(account("ebatt", true, "deleted"), "kereru", operatorMember)).toBe(false);
  });

  it("should let a null site owner org admit only home accounts and operator staff", () => {
    const ethospower = facts(null, [member(EPB, "business"), member("org_u_1", "personal")]);
    expect(canHoldSessionOnSite(account("ebatt"), "ethospower", ethospower)).toBe(false);
    expect(canHoldSessionOnSite(account("ebatt"), "ethospower", facts(null))).toBe(false);
    expect(canHoldSessionOnSite(account("ebatt"), "ethospower", operatorMember)).toBe(true);
    expect(canHoldSessionOnSite(account("ethospower"), "ethospower", facts(null))).toBe(true);
  });
});

interface RecordingDB {
  db: D1Database;
  prepare: ReturnType<typeof vi.fn>;
}

/**
 * A fake D1 whose prepare is recorded, whose facts query (`all`) returns the given rows and whose
 * invitation read (`first`) returns `invitation`. The invitation read is only reached on the path
 * that would otherwise refuse (EBATT-669 §2.3).
 */
interface FakeStatement {
  bind(...values: unknown[]): FakeStatement;
  all(): Promise<{ results: Record<string, unknown>[]; success: boolean; meta: Record<string, unknown> }>;
  first(): Promise<Record<string, unknown> | null>;
}

function recordingDB(rows: Record<string, unknown>[], invitation: Record<string, unknown> | null = null): RecordingDB {
  const prepare = vi.fn((_sql: string) => {
    const stmt: FakeStatement = {
      bind: () => stmt,
      all: async () => ({ results: rows, success: true, meta: {} }),
      first: async () => invitation,
    };
    return stmt;
  });
  return { db: { prepare } as unknown as D1Database, prepare };
}

const FACT_ROW = () => ({
  site_owner_org_id: EPB, org_id: EPB, slug: "kereru", kind: "business", name: "Kereru Power",
  role: "member", project_access: "own", can_see_cost: 0, capabilities: "C1,C2",
});

describe("admitOnSite (EBATT-651 Sprint 4)", () => {
  it("should answer true on the home site without reading D1", async () => {
    const fake = recordingDB([]);
    await expect(admitOnSite(fake.db, "u-1", account("kereru"), "kereru")).resolves.toBe(true);
    expect(fake.prepare).not.toHaveBeenCalled();
  });

  it("should run exactly one facts query for a non-home account and return the rule's answer", async () => {
    const fake = recordingDB([FACT_ROW()]);
    await expect(admitOnSite(fake.db, "u-1", account("ebatt"), "kereru")).resolves.toBe(true);
    expect(fake.prepare).toHaveBeenCalledTimes(1);
  });

  it("should refuse a non-home account with no qualifying membership after one invitation read", async () => {
    const fake = recordingDB([{ ...FACT_ROW(), org_id: null, slug: null, kind: null, name: null,
      role: null, project_access: null, can_see_cost: null, capabilities: null }]);
    await expect(admitOnSite(fake.db, "u-1", account("ebatt"), "kereru")).resolves.toBe(false);
    expect(fake.prepare).toHaveBeenCalledTimes(2);
  });

  it("should admit a non-home verified active invitee of the site's owner org (EBATT-669 §2.3)", async () => {
    const fake = recordingDB([
      { ...FACT_ROW(), org_id: null, slug: null, kind: null, name: null,
        role: null, project_access: null, can_see_cost: null, capabilities: null },
    ], { hit: 1 });
    await expect(admitOnSite(fake.db, "u-1", account("ebatt"), "kereru")).resolves.toBe(true);
    expect(fake.prepare).toHaveBeenCalledTimes(2);
  });

  it("should skip the invitation read for an unverified or suspended account", async () => {
    const noMembership = [{ ...FACT_ROW(), org_id: null, slug: null, kind: null, name: null,
      role: null, project_access: null, can_see_cost: null, capabilities: null }];
    const unverified = recordingDB(noMembership, { hit: 1 });
    const suspended = recordingDB(noMembership, { hit: 1 });

    await expect(admitOnSite(unverified.db, "u-1", account("ebatt", false), "kereru")).resolves.toBe(false);
    await expect(admitOnSite(suspended.db, "u-1", account("ebatt", true, "suspended"), "kereru")).resolves.toBe(false);
    expect(unverified.prepare).toHaveBeenCalledTimes(1);
    expect(suspended.prepare).toHaveBeenCalledTimes(1);
  });

  it("should propagate a read failure instead of defaulting", async () => {
    const db = { prepare: () => { throw new Error("D1 unavailable"); } } as unknown as D1Database;
    await expect(admitOnSite(db, "u-1", account("ebatt"), "kereru")).rejects.toThrow("D1 unavailable");
  });
});
