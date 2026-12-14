/**
 * EBATT-998 §4.6 / Sprint 1 Phase 3: a walk over every src/app/**\/page.tsx that fails when a
 * public page is in neither the registry nor a documented non-public category. Each exemption is
 * proven from its own source, never by name alone.
 *
 * Classification order (a page passes on the first rule that holds):
 *   1. noindex proof; 2. never-render proof; 3. gated proof; 4. registered.
 */
import { describe, expect, it } from "vitest";
import {
  PUBLIC_ROUTES,
  PUBLIC_ROUTE_TEMPLATES,
} from "@/lib/seo/routes";
import {
  NEVER_RENDER,
  NEVER_RENDERS,
  NOINDEX,
  pageFileForRoute,
  pageFiles,
  routeOf,
  sourceFor,
} from "./page-walk";

/** /reviewed-design 404s unless REVIEWED_DESIGN_ENABLED is set; absent from wrangler.jsonc. */
const GATED = "reviewed-design/page.tsx";

const FILES = pageFiles();
const REGISTERED_PATHS = new Set(PUBLIC_ROUTES.map((entry) => entry.path));

type Category = "noindex" | "never-render" | "gated" | "registered";

/** Returns the category that classifies the page, or null when nothing proves it. */
function classify(file: string): Category | null {
  const text = sourceFor(file);
  const path = routeOf(file);
  if (NOINDEX.test(text)) return "noindex";
  if (NEVER_RENDER.has(file) && NEVER_RENDERS.test(text)) return "never-render";
  if (file === GATED && text.includes("notFound()") && text.includes("getDesignReviewOffer")) {
    return "gated";
  }
  if (REGISTERED_PATHS.has(path)) return "registered";
  if (PUBLIC_ROUTE_TEMPLATES.includes(path)) return "registered";
  return null;
}

describe("EBATT-998: every page is registered or a proven exception", () => {
  it("should find every page file (non-vacuous)", () => {
    expect(FILES.length).toBeGreaterThanOrEqual(70);
  });

  it("should keep the registry non-vacuous", () => {
    expect(PUBLIC_ROUTES.length).toBeGreaterThanOrEqual(25);
  });

  it.each(FILES)("%s is registered or proves its own exception", (file) => {
    const category = classify(file);
    expect(
      category,
      `${file}: add a PUBLIC_ROUTES row, or prove index:false / a redirect / a gated 404 in its source`,
    ).not.toBeNull();
  });

  it("should map every registry path back to an existing page file", () => {
    for (const entry of PUBLIC_ROUTES) {
      const file = pageFileForRoute(entry.path);
      expect(FILES, `${entry.path} maps to ${file}`).toContain(file);
      expect(routeOf(file), `${file} derives ${entry.path}`).toBe(entry.path);
    }
  });

  it("should prove each never-render exemption in its own source", () => {
    for (const file of NEVER_RENDER) {
      expect(FILES, `${file} exists`).toContain(file);
      expect(NEVER_RENDERS.test(sourceFor(file)), `${file}: redirect() or notFound()`).toBe(true);
    }
  });

  it("should prove the gated page's 404 switch in its own source", () => {
    expect(FILES).toContain(GATED);
    const text = sourceFor(GATED);
    expect(text, `${GATED}: notFound()`).toContain("notFound()");
    expect(text, `${GATED}: getDesignReviewOffer`).toContain("getDesignReviewOffer");
  });

  it("should name every template that stands in for data-enumerated URLs", () => {
    for (const template of PUBLIC_ROUTE_TEMPLATES) {
      const file = `${template.slice(1)}/page.tsx`;
      expect(FILES, `${template} maps to ${file}`).toContain(file);
    }
  });
});
