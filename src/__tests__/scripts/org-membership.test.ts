/**
 * EBATT-656 Sprint 2 — scripts/org-membership.ts (amendment A3).
 * The tool is print-only: buildCommand either returns one complete statement or throws.
 */
import { describe, it, expect } from "vitest";
import { buildCommand } from "../../../scripts/org-membership";

const PLATFORM_RIGHTS_NOTE =
  "platform rights need users.role admin/super_admin AND org_ebatt membership (OD-20).";
const OPERATOR_COUNT_SQL =
  "SELECT COUNT(*) AS operator_members FROM memberships WHERE org_id = 'org_ebatt';";

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    return (error as Error).message;
  }
  throw new Error("expected buildCommand to throw");
}

describe("org-membership add", () => {
  it("emits the upsert INSERT … SELECT with an id-or-slug org match", () => {
    const { sql, warning } = buildCommand([
      "add", "Staff@Kereru.Example", "org_kereru", "admin", "team",
    ]);
    expect(sql).toContain(
      "INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)",
    );
    expect(sql).toContain("SELECT u.id, o.id, 'admin', 'team', 0, 'operator'");
    expect(sql).toContain("WHERE u.email = 'staff@kereru.example'");
    expect(sql).toContain("(o.id = 'org_kereru' OR o.slug = 'org_kereru')");
    expect(sql).toContain("ON CONFLICT(user_id, org_id) DO UPDATE");
    expect(sql).toContain("role = excluded.role");
    expect(warning).toBeUndefined();
  });

  it("defaults the role to member and project access to own", () => {
    const { sql } = buildCommand(["add", "a@b.co", "org_kereru"]);
    expect(sql).toContain("'member', 'own', 0, 'operator'");
  });

  it("matches the organisation by slug too", () => {
    const { sql } = buildCommand(["add", "a@b.co", "kereru"]);
    expect(sql).toContain("(o.id = 'kereru' OR o.slug = 'kereru')");
  });

  it("warns that org_ebatt membership grants platform rights", () => {
    for (const org of ["org_ebatt", "ebatt"]) {
      const { warning } = buildCommand(["add", "a@b.co", org, "admin"]);
      expect(warning).toContain(PLATFORM_RIGHTS_NOTE);
      expect(warning).toContain("PLATFORM rights");
    }
  });

  it("refuses an invalid role, an invalid project access, a bad email and unsafe values", () => {
    expect(messageOf(() => buildCommand(["add", "a@b.co", "org_x", "superuser"])))
      .toContain("role must be one of");
    expect(messageOf(() => buildCommand(["add", "a@b.co", "org_x", "member", "everything"])))
      .toContain("project access must be one of");
    expect(messageOf(() => buildCommand(["add", "not-an-email", "org_x"])))
      .toContain("not an email");
    expect(messageOf(() => buildCommand(["add", "a@b.co", "org x"])))
      .toContain("refusing to interpolate org");
    expect(messageOf(() => buildCommand(["add", "a'b@c.co", "org_x"])))
      .toContain("refusing to interpolate email");
  });

  it("requires an email and an organisation", () => {
    expect(messageOf(() => buildCommand([]))).toContain("usage: org-membership.ts");
    expect(messageOf(() => buildCommand(["add", "a@b.co"]))).toContain("usage: org-membership.ts");
    expect(messageOf(() => buildCommand(["remove", "a@b.co"]))).toContain("usage: org-membership.ts");
  });

  it("prints help text saying a removed personal/vendor_join membership is recreated", () => {
    const help = messageOf(() => buildCommand([]));
    expect(help).toContain("`personal` or `vendor_join` membership is recreated at the user's next sign-in");
  });
});

describe("org-membership remove", () => {
  it("emits the scoped DELETE for a non-operator org", () => {
    const { sql, warning } = buildCommand(["remove", "a@b.co", "org_kereru"]);
    expect(sql).toContain("DELETE FROM memberships");
    expect(sql).toContain("WHERE user_id = (SELECT id FROM users WHERE email = 'a@b.co')");
    expect(sql).toContain(
      "AND org_id IN (SELECT id FROM organisations WHERE id = 'org_kereru' OR slug = 'org_kereru')",
    );
    expect(warning).toBeUndefined();
  });

  it("refuses to remove org_ebatt without --force and names the operator-count query", () => {
    for (const org of ["org_ebatt", "ebatt"]) {
      const message = messageOf(() => buildCommand(["remove", "a@b.co", org]));
      expect(message).toContain("--force");
      expect(message).toContain(OPERATOR_COUNT_SQL);
      expect(message).not.toContain("DELETE FROM memberships");
    }
  });

  it("emits the DELETE and the warning with --force, wherever the flag appears", () => {
    for (const argv of [
      ["remove", "a@b.co", "org_ebatt", "--force"],
      ["remove", "--force", "a@b.co", "org_ebatt"],
    ]) {
      const { sql, warning } = buildCommand(argv);
      expect(sql).toContain("DELETE FROM memberships");
      expect(sql).toContain("id = 'org_ebatt' OR slug = 'org_ebatt'");
      expect(warning).toContain(PLATFORM_RIGHTS_NOTE);
      expect(warning).toContain(OPERATOR_COUNT_SQL);
    }
  });

  it("lower-cases the email in the emitted SQL", () => {
    const { sql } = buildCommand(["remove", "Mixed.Case@Example.COM", "org_kereru"]);
    expect(sql).toContain("WHERE email = 'mixed.case@example.com'");
    expect(sql).not.toContain("Mixed.Case");
  });
});

describe("org-membership list", () => {
  it("emits the joined SELECT ordered by org id", () => {
    const { sql, warning } = buildCommand(["list", "A@B.co"]);
    expect(sql).toContain("SELECT m.org_id, o.slug, m.role, m.project_access, m.can_see_cost, m.source");
    expect(sql).toContain("FROM memberships m JOIN organisations o ON o.id = m.org_id");
    expect(sql).toContain("JOIN users u ON u.id = m.user_id");
    expect(sql).toContain("WHERE u.email = 'a@b.co' ORDER BY m.org_id;");
    expect(warning).toBeUndefined();
  });
});
