/**
 * EBATT-673 (MT-P1B-S2) Sprint 2: the org-scope kernel, pure unit tests (no D1).
 *
 * Proves the decision table of `projectScope`, the creator rule of `orgScope` in both modes, the
 * A4 single-shape org clause (membership re-read inside the SQL), the A2 operator→personal rule,
 * the fail-closed viewer write clause, the alias guard, and the generated role/access lists.
 * Does NOT prove any SQL against a real engine — that is `project-scope-sql.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { MembershipRole, OrgSummary, ProjectAccess } from "@/lib/orgs/types";
import {
  PROJECT_SHARED_ACCESS,
  PROJECT_WRITE_ROLES,
  canWriteProjects,
  orgIdForInsert,
  orgScope,
  personalOrgId,
  projectScope,
  toProjectScope,
  type ProjectScope,
} from "@/lib/data/project-scope";

function org(id: string, kind: OrgSummary["kind"]): OrgSummary {
  return { id, slug: id.replace(/^org_/, ""), kind, name: id };
}

function actor(
  actorOrg: OrgSummary | null,
  role: MembershipRole | null = "member",
  projectAccess: ProjectAccess | null = "all",
): ActorContext {
  return {
    org: actorOrg,
    membershipRole: role,
    projectAccess,
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: actorOrg?.kind === "operator",
  };
}

function orgScopeOf(
  kind: "org" | "creator",
  role: MembershipRole = "member",
  projectAccess: ProjectAccess = "all",
): ProjectScope {
  return kind === "creator"
    ? { kind: "creator", userId: "u-1" }
    : { kind: "org", userId: "u-1", orgId: "org_kereru", role, projectAccess };
}

const READ = (alias: string): string =>
  `(${alias}.org_id = ? AND EXISTS (SELECT 1 FROM memberships psm WHERE psm.user_id = ? AND psm.org_id = ${alias}.org_id AND (psm.project_access IN ('team', 'all') OR ${alias}.user_id = ?)))`;
const WRITE = (alias: string): string =>
  `(${alias}.org_id = ? AND EXISTS (SELECT 1 FROM memberships psm WHERE psm.user_id = ? AND psm.org_id = ${alias}.org_id AND psm.role IN ('owner', 'admin', 'member') AND (psm.project_access IN ('team', 'all') OR ${alias}.user_id = ?)))`;

describe("projectScope (EBATT-673 A2)", () => {
  it("should be the creator rule with no actor", () => {
    expect(projectScope({ userId: "u-1" })).toEqual({ kind: "creator", userId: "u-1" });
  });

  it("should be the creator rule when the actor holds no org", () => {
    expect(projectScope({ userId: "u-1", actor: actor(null) })).toEqual({
      kind: "creator",
      userId: "u-1",
    });
  });

  it("should be the creator rule when the actor has no membershipRole or projectAccess", () => {
    expect(projectScope({ userId: "u-1", actor: actor(org("org_kereru", "business"), null) })).toEqual({
      kind: "creator",
      userId: "u-1",
    });
    expect(
      projectScope({
        userId: "u-1",
        actor: actor(org("org_kereru", "business"), "member", null),
      }),
    ).toEqual({ kind: "creator", userId: "u-1" });
  });

  it("should carry a business org's id, access and role", () => {
    expect(
      projectScope({
        userId: "u-1",
        actor: actor(org("org_kereru", "business"), "admin", "team"),
      }),
    ).toEqual({
      kind: "org",
      userId: "u-1",
      orgId: "org_kereru",
      projectAccess: "team",
      role: "admin",
    });
  });

  it("should resolve an operator-staff actor to their personal org, never org_ebatt (A2)", () => {
    expect(
      projectScope({
        userId: "u-staff",
        actor: actor(org("org_ebatt", "operator"), "admin", "all"),
      }),
    ).toEqual({
      kind: "org",
      userId: "u-staff",
      orgId: "org_u_u-staff",
      projectAccess: "all",
      role: "owner",
    });
    expect(personalOrgId("u-staff")).toBe("org_u_u-staff");
  });
});

describe("toProjectScope / canWriteProjects / orgIdForInsert", () => {
  it("should treat a string as the creator rule", () => {
    expect(toProjectScope("u-1")).toEqual({ kind: "creator", userId: "u-1" });
    expect(toProjectScope(orgScopeOf("org"))).toEqual(orgScopeOf("org"));
  });

  it("should allow writes for a creator and every write role, and refuse an org viewer", () => {
    expect(canWriteProjects(orgScopeOf("creator"))).toBe(true);
    for (const role of PROJECT_WRITE_ROLES) {
      expect(canWriteProjects(orgScopeOf("org", role))).toBe(true);
    }
    expect(canWriteProjects(orgScopeOf("org", "viewer"))).toBe(false);
  });

  it("should stamp the org id for an org scope and null for a string (0091 trigger assigns)", () => {
    expect(orgIdForInsert(orgScopeOf("org"))).toBe("org_kereru");
    expect(orgIdForInsert("u-1")).toBeNull();
  });
});

describe("orgScope (EBATT-673 D2/A4)", () => {
  it("should use the creator rule in both modes", () => {
    expect(orgScope("a", "u-1")).toEqual({ orgSql: "(a.user_id = ?)", orgParams: ["u-1"] });
    expect(orgScope("a", "u-1", "write")).toEqual({
      orgSql: "(a.user_id = ?)",
      orgParams: ["u-1"],
    });
  });

  it("should use one read shape for own, team and all (the live membership decides)", () => {
    for (const access of ["own", "team", "all"] as ProjectAccess[]) {
      expect(orgScope("a", orgScopeOf("org", "member", access))).toEqual({
        orgSql: READ("a"),
        orgParams: ["org_kereru", "u-1", "u-1"],
      });
    }
  });

  it("should fail closed for an org viewer's write and use the write shape for every write role", () => {
    const viewer: ProjectScope = {
      kind: "org",
      userId: "u-1",
      orgId: "org_kereru",
      role: "viewer",
      projectAccess: "team",
    };
    expect(orgScope("a", viewer, "write")).toEqual({ orgSql: "(0)", orgParams: [] });
    for (const role of ["owner", "admin", "member"] as MembershipRole[]) {
      expect(orgScope("a", orgScopeOf("org", role), "write")).toEqual({
        orgSql: WRITE("a"),
        orgParams: ["org_kereru", "u-1", "u-1"],
      });
    }
  });

  it("should generate the role and access lists from the exported constants", () => {
    expect(`'${PROJECT_WRITE_ROLES.join("', '")}'`).toBe("'owner', 'admin', 'member'");
    expect(`'${PROJECT_SHARED_ACCESS.join("', '")}'`).toBe("'team', 'all'");
    expect(orgScope("a", orgScopeOf("org"), "write").orgSql).toContain(
      "psm.role IN ('owner', 'admin', 'member')",
    );
    expect(orgScope("a", orgScopeOf("org")).orgSql).toContain(
      "psm.project_access IN ('team', 'all')",
    );
  });

  it("should throw on an alias that is not a plain identifier, and on the reserved psm", () => {
    const scope = orgScopeOf("org");
    expect(() => orgScope("pc; DROP", scope)).toThrow(/invalid alias/);
    expect(() => orgScope("", scope)).toThrow(/invalid alias/);
    expect(() => orgScope("psm", scope)).toThrow(/invalid alias/);
  });
});
