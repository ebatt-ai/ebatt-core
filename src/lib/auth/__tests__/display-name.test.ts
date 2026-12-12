/**
 * EBATT-495 Sprint 2 (T7–T11) — unit coverage of `resolveUserDisplayName`.
 *
 * The helper replaced `user?.name ?? user?.email ?? 'User'`, an expression that
 * could never evaluate its first branch because `users` has no `name` column
 * (SPEC §2.1; the effective shape is the 19-column rebuild in
 * `migrations/0038a_users-role-expert-rebuild.sql`). These cases pin the
 * precedence chain the helper reproduces from columns that DO exist.
 *
 * T10 is the load-bearing one: `.trim()` runs BEFORE the emptiness test
 * (`display-name.ts:29`), so a whitespace-only `first_name` falls through to
 * the email rather than rendering a blank "prepared by" line on the exported
 * transcript. A naive `??` chain passes every other case here and gets that one
 * wrong — the same trap EBATT-494 hit with `errorText: ''`.
 */
import { describe, it, expect } from "vitest";
import {
  USER_DISPLAY_NAME_COLUMNS,
  resolveUserDisplayName,
} from "@/lib/auth/display-name";

describe("resolveUserDisplayName (EBATT-495)", () => {
  it("T7: joins first_name and last_name when both are present", () => {
    expect(
      resolveUserDisplayName({
        first_name: "Ada",
        last_name: "Lovelace",
        email: "a@x",
      }),
    ).toBe("Ada Lovelace");
  });

  it("T8: returns first_name alone when last_name is null", () => {
    expect(
      resolveUserDisplayName({
        first_name: "Ada",
        last_name: null,
        email: "a@x",
      }),
    ).toBe("Ada");
  });

  it("T9: returns last_name alone when first_name is null", () => {
    expect(
      resolveUserDisplayName({
        first_name: null,
        last_name: "Lovelace",
        email: "a@x",
      }),
    ).toBe("Lovelace");
  });

  it("T10: falls through to email when the name parts are whitespace-only", () => {
    // `??` would return '  ' here and print a blank line on the PDF.
    expect(
      resolveUserDisplayName({
        first_name: "  ",
        last_name: "",
        email: "a@x",
      }),
    ).toBe("a@x");
  });

  it("T10b: trims a padded email rather than returning the padding", () => {
    expect(
      resolveUserDisplayName({
        first_name: null,
        last_name: null,
        email: "  a@x  ",
      }),
    ).toBe("a@x");
  });

  it("T10c: trims the name parts it does return", () => {
    expect(
      resolveUserDisplayName({
        first_name: "  Ada  ",
        last_name: "  Lovelace  ",
        email: "a@x",
      }),
    ).toBe("Ada Lovelace");
  });

  it("T11: falls back to 'User' when every column is null", () => {
    expect(
      resolveUserDisplayName({
        first_name: null,
        last_name: null,
        email: null,
      }),
    ).toBe("User");
  });

  it("T11b: falls back to 'User' for an absent row (the 200-not-500 path)", () => {
    // `.first()` returns null when the user row is gone; the route must still
    // answer 200 with a sane name, never throw.
    expect(resolveUserDisplayName(null)).toBe("User");
    expect(resolveUserDisplayName(undefined)).toBe("User");
  });

  it("T11c: honours a caller-supplied fallback", () => {
    expect(resolveUserDisplayName(null, "Engineer")).toBe("Engineer");
    expect(resolveUserDisplayName({}, "Engineer")).toBe("Engineer");
  });

  it("does not consider company_name (SPEC §2.5 — deliberately out of the chain)", () => {
    // Cast: company_name is not part of UserDisplayNameRow by design. Passing it
    // must change nothing, which is the assertion.
    const row = {
      first_name: null,
      last_name: null,
      email: null,
      company_name: "Acme Power",
    } as unknown as Parameters<typeof resolveUserDisplayName>[0];
    expect(resolveUserDisplayName(row)).toBe("User");
  });

  it("pins USER_DISPLAY_NAME_COLUMNS to the columns a caller must SELECT", () => {
    // The contract the route's SELECT is meant to honour. A column added here
    // without widening the SELECT would silently degrade every display name.
    expect([...USER_DISPLAY_NAME_COLUMNS]).toEqual([
      "email",
      "first_name",
      "last_name",
    ]);
    // `name` is the column that does not exist — the whole point of #962.
    expect(USER_DISPLAY_NAME_COLUMNS).not.toContain("name");
  });
});
