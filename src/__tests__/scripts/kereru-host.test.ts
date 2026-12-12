/**
 * EBATT-947 Sprint 1: the shared fictional-tenant host helper and the twenty §8.A probes.
 * The probe list is fixed on purpose: no directory scan, no git grep. Probes move to the new
 * path in Sprints 2–5; the tolerant HELPER_IMPORT leaves in Sprint 5.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KERERU_CANONICAL,
  KERERU_COOKIE_DOMAIN,
  KERERU_HOST,
  KERERU_ORIGIN,
} from "../../../scripts/lib/kereru-host";

const KERERU_PROBES = [
  "scripts/verify-dsc-c1-console-ui.ts",
  "scripts/verify-dsc-c1-console.ts",
  "scripts/verify-dsc-c1-owned-rows.ts",
  "scripts/verify-dsc-c1-upsert.ts",
  "scripts/verify-dsc-pw-tenant-brand.ts",
  "scripts/verify-ebatt-610-favicon-runtime.ts",
  "scripts/verify-ebatt-615-tenant-metadata-runtime.ts",
  "scripts/verify-ebatt-618-staff-signin.ts",
  "scripts/verify-ebatt-bugfix-1531-catalog-scope.ts",
  "scripts/verify-mt-p0-one-tenant.ts",
  "scripts/verify-mt-p0-operator-admin.ts",
  "scripts/verify-mt-p1a-accept.ts",
  "scripts/verify-mt-p1a-actor.ts",
  "scripts/verify-mt-p1a-issue.ts",
  "scripts/verify-mt-p1a-orgs.ts",
  "scripts/verify-mt-p1a-quotes.ts",
  "scripts/verify-mt-p1a-site-routing.ts",
  "scripts/verify-mt-p1b-org-admin.ts",
  "scripts/verify-mt-p1b-org-projects.ts",
  "scripts/verify-mt-p1b-org-rfqs.ts",
] as const;

const METADATA_PROBE = "scripts/verify-ebatt-615-tenant-metadata-runtime.ts";
const HELPER_IMPORT = 'from "./lib/kereru-host"';

const readProbe = (path: string): string => readFileSync(join(process.cwd(), path), "utf8");

describe("scripts/lib/kereru-host", () => {
  it("should keep the fictional host and origin and expect a host-only session cookie", () => {
    expect(KERERU_HOST).toBe("kereru.example");
    expect(KERERU_ORIGIN).toBe("https://kereru.example");
    expect(KERERU_COOKIE_DOMAIN).toBe("");
  });

  it("should match only the bare Kereru origin as the canonical URL", () => {
    expect(KERERU_CANONICAL.test("https://kereru.example")).toBe(true);
    expect(KERERU_CANONICAL.test("https://kereru.example/")).toBe(true);
    expect(KERERU_CANONICAL.test("https://kereruXexample")).toBe(false);
    expect(KERERU_CANONICAL.test("https://kereru.example/x")).toBe(false);
    expect(KERERU_CANONICAL.test("http://kereru.example")).toBe(false);
  });
});

describe("Sprint 1–2 §8.A probes", () => {
  it("should list all twenty probes", () => {
    expect(KERERU_PROBES).toHaveLength(20);
  });

  it.each(KERERU_PROBES)("should import the fictional host from the helper in %s", (path) => {
    const source = readProbe(path);
    expect(source).not.toMatch(/const KERERU_HOST\s*=/);
    expect(source).toMatch(HELPER_IMPORT);
  });

  it("should leave no local origin or canonical declaration in the metadata probe", () => {
    const source = readProbe(METADATA_PROBE);
    expect(source).not.toMatch(/const KERERU_ORIGIN\s*=/);
    expect(source).not.toMatch(/const KERERU_CANONICAL\s*=/);
  });
});
