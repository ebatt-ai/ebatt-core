/**
 * EBATT-998 Sprint 1 §5: the registry's shape, uniqueness, tenant derivation, the
 * disallow/public disjointness and the two helpers. The per-page classification walk lives in
 * route-registry-walk.test.ts; this file keeps the cross-check the spec names (the page-file
 * count, the reverse mapping and the six exemption proofs).
 */
import { describe, expect, it } from "vitest";
import { isCompanyPage } from "@/lib/seo/company-pages";
import {
  PUBLIC_ROUTES,
  PUBLIC_ROUTE_TEMPLATES,
  ROBOTS_DISALLOW_PREFIXES,
  routeUrl,
} from "@/lib/seo/routes";
import {
  NEVER_RENDER,
  NEVER_RENDERS,
  pageFileForRoute,
  pageFiles,
  routeOf,
  sourceFor,
} from "./page-walk";

const CHANGE_FREQUENCIES = [
  "always",
  "hourly",
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "never",
] as const;

const FILES = pageFiles();

describe("EBATT-998: public route registry", () => {
  it("should hold 25 unique, well-formed rows", () => {
    expect(PUBLIC_ROUTES).toHaveLength(25);

    const paths = PUBLIC_ROUTES.map((entry) => entry.path);
    expect(new Set(paths).size).toBe(paths.length);

    for (const entry of PUBLIC_ROUTES) {
      expect(entry.path.startsWith("/"), `${entry.path}: starts with /`).toBe(true);
      expect(
        entry.path === "/" || !entry.path.endsWith("/"),
        `${entry.path}: no trailing slash`,
      ).toBe(true);
      expect(entry.title.trim().length, `${entry.path}: non-empty title`).toBeGreaterThan(0);
      expect(
        entry.description.trim().length,
        `${entry.path}: non-empty description`,
      ).toBeGreaterThan(0);
      expect(entry.priority, `${entry.path}: priority in (0, 1]`).toBeGreaterThan(0);
      expect(entry.priority, `${entry.path}: priority in (0, 1]`).toBeLessThanOrEqual(1);
      expect(CHANGE_FREQUENCIES, `${entry.path}: known changeFrequency`).toContain(
        entry.changeFrequency,
      );
    }
  });

  it("should contain the 21 hand-listed routes and the four it missed", () => {
    const paths = new Set(PUBLIC_ROUTES.map((entry) => entry.path));
    for (const expected of [
      "/",
      "/batteries",
      "/ai-assistant",
      "/battery-search",
      "/design-studio",
      "/methodology",
      "/methodology/adr",
      "/tools/ieee-485-battery-sizing",
    ]) {
      expect(paths.has(expected), `${expected} is registered`).toBe(true);
    }
  });

  it("should not contain any noindex path", () => {
    const paths = new Set(PUBLIC_ROUTES.map((entry) => entry.path));
    for (const noindex of [
      "/trust/first-claim",
      "/trust/en-50272-2",
      "/features/issues",
      "/quotes",
      "/admin-13",
      "/auth/login",
    ]) {
      expect(paths.has(noindex), `${noindex} stays out of the registry`).toBe(false);
    }
  });

  it("should derive tenant from the company-page list on every row", () => {
    const byPath = new Map(PUBLIC_ROUTES.map((entry) => [entry.path, entry]));
    const tenantPaths = ["/", "/tools", "/contact", "/batteries", "/design-studio"];
    const companyPaths = [
      "/pricing",
      "/about",
      "/vendors",
      "/features",
      "/methodology/adr",
      "/guides/typical-order-of-documents",
    ];
    for (const path of tenantPaths) {
      expect(byPath.get(path)?.tenant, `${path}: tenant route`).toBe(true);
    }
    for (const path of companyPaths) {
      expect(byPath.get(path)?.tenant, `${path}: company page`).toBe(false);
    }
    for (const entry of PUBLIC_ROUTES) {
      expect(entry.tenant, `${entry.path}: tenant === !isCompanyPage(path)`).toBe(
        !isCompanyPage(entry.path),
      );
    }
  });

  it("should disallow the eight private prefixes and never disallow a public route", () => {
    for (const prefix of [
      "/admin-13/",
      "/admin-atlas-7/",
      "/admin-catalogue-review/",
      "/admin-interviews/",
      "/auth/",
      "/api/",
      "/purchase/",
      "/offline",
    ]) {
      expect(ROBOTS_DISALLOW_PREFIXES, `${prefix} is disallowed`).toContain(prefix);
    }
    for (const entry of PUBLIC_ROUTES) {
      const disallowed = ROBOTS_DISALLOW_PREFIXES.some((prefix) =>
        entry.path.startsWith(prefix),
      );
      expect(disallowed, `${entry.path}: a public route is never disallowed`).toBe(false);
    }
  });

  it("should build a route URL from an origin and a path", () => {
    expect(routeUrl("https://x", "/")).toBe("https://x");
    expect(routeUrl("https://x", "/tools")).toBe("https://x/tools");
  });

  it("should name exactly the adjudication template", () => {
    expect([...PUBLIC_ROUTE_TEMPLATES]).toEqual(["/methodology/adr/[slug]"]);
  });

  it("should map every registry path back to an existing page file", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(70);
    for (const entry of PUBLIC_ROUTES) {
      const file = pageFileForRoute(entry.path);
      expect(FILES, `${entry.path} maps to ${file}`).toContain(file);
    }
  });

  it("should find source proof for each never-render exemption and the gated page", () => {
    for (const file of NEVER_RENDER) {
      expect(FILES, `${file} exists`).toContain(file);
      expect(NEVER_RENDERS.test(sourceFor(file)), `${file}: redirect() or notFound()`).toBe(true);
    }
    const gated = sourceFor("reviewed-design/page.tsx");
    expect(gated).toContain("notFound()");
    expect(gated).toContain("getDesignReviewOffer");
    expect(routeOf("reviewed-design/page.tsx")).toBe("/reviewed-design");
  });
});
