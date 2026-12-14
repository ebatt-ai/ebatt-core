/**
 * EBATT-1000 Sprint 2 (SPEC §5 Sprint 2 cases 1–5): the stored-path cleaner and the six dynamic
 * route patterns. Pure functions only — no wall clock, no network, no database.
 */
import { describe, expect, it } from "vitest";
import { MAX_PAGE_PATH_CHARS, cleanPagePath, patternPagePath } from "../paths";

describe("cleanPagePath", () => {
  it("cuts at the first query or fragment delimiter", () => {
    expect(cleanPagePath("/tools?utm_source=x#top")).toBe("/tools");
    expect(cleanPagePath("/quotes/abc?x=1")).toBe("/quotes/abc");
    expect(cleanPagePath("/tools#top?x")).toBe("/tools");
  });

  it("rejects a non-path, a protocol-relative path, an empty path, an over-long path and controls", () => {
    expect(cleanPagePath("tools")).toBeNull();
    expect(cleanPagePath("//evil.example/x")).toBeNull();
    expect(cleanPagePath("")).toBeNull();
    expect(cleanPagePath("/" + "a".repeat(300))).toBeNull();
    expect(cleanPagePath("/x\u0000y")).toBeNull();
  });

  it("keeps a path at the maximum length", () => {
    const atLimit = "/" + "a".repeat(MAX_PAGE_PATH_CHARS - 1);
    expect(atLimit).toHaveLength(MAX_PAGE_PATH_CHARS);
    expect(cleanPagePath(atLimit)).toBe(atLimit);
  });
});

describe("MAX_PAGE_PATH_CHARS", () => {
  it("is 300", () => {
    expect(MAX_PAGE_PATH_CHARS).toBe(300);
  });
});

describe("patternPagePath", () => {
  it("replaces the project id and preserves a deeper tail, leaving `new` static", () => {
    expect(patternPagePath("/projects/abc")).toBe("/projects/[id]");
    expect(patternPagePath("/projects/abc/drawings")).toBe("/projects/[id]/drawings");
    expect(patternPagePath("/projects/new")).toBe("/projects/new");
    expect(patternPagePath("/projects")).toBe("/projects");
  });

  it("maps quotes and design packages", () => {
    expect(patternPagePath("/quotes/q-1")).toBe("/quotes/[id]");
    expect(patternPagePath("/quotes/new")).toBe("/quotes/new");
    expect(patternPagePath("/design-packages/p1")).toBe("/design-packages/[packageId]");
  });

  it("maps the expert queue, seller quote and manufacturer rfq routes", () => {
    expect(patternPagePath("/expert-queue/e1")).toBe("/expert-queue/[id]");
    expect(patternPagePath("/seller/rfqs/r1/quote")).toBe("/seller/rfqs/[rfqId]/quote");
    expect(patternPagePath("/manufacturer/portal/rfq/9")).toBe("/manufacturer/portal/rfq/[id]");
  });

  it("leaves an unlisted path unchanged", () => {
    expect(patternPagePath("/tools")).toBe("/tools");
    expect(patternPagePath("/")).toBe("/");
  });
});
