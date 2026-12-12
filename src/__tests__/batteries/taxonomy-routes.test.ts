/**
 * Route-level tests for taxonomy API endpoints (EBATT-006D).
 * GET /api/v1/taxonomy and POST /api/v1/taxonomy/normalize.
 */
import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

describe("GET /api/v1/taxonomy", () => {
  async function getTaxonomy(params?: string): Promise<Response> {
    const { GET } = await import("@/app/api/v1/taxonomy/route");
    const url = `http://localhost/api/v1/taxonomy${params ? `?${params}` : ""}`;
    const request = new NextRequest(url);
    return GET(request);
  }

  it("returns all terms without category filter", async () => {
    const res = await getTaxonomy();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.terms.length).toBeGreaterThan(10);
    expect(data.result.categories).toBeDefined();
  });

  it("filters by chemistry category", async () => {
    const res = await getTaxonomy("category=chemistry");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.terms).toHaveLength(7);
    for (const term of data.result.terms) {
      expect(term.category).toBe("chemistry");
    }
  });

  it("filters by application category", async () => {
    const res = await getTaxonomy("category=application");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.terms).toHaveLength(8);
  });

  it("filters by new electrical_params category", async () => {
    const res = await getTaxonomy("category=electrical_params");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.terms.length).toBeGreaterThanOrEqual(7);
    for (const term of data.result.terms) {
      expect(term.category).toBe("electrical_params");
    }
  });

  it("returns 400 for invalid category", async () => {
    const res = await getTaxonomy("category=nuclear");
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("validation_error");
  });

  it("sets Cache-Control public 1h", async () => {
    const res = await getTaxonomy();
    expect(res.headers.get("Cache-Control")).toContain("max-age=3600");
  });

  it("returns term summaries without aliases", async () => {
    const res = await getTaxonomy("category=chemistry");
    const data = await res.json();
    const term = data.result.terms[0];
    expect(term.canonical).toBeDefined();
    expect(term.category).toBeDefined();
    expect(term.description).toBeDefined();
    expect(term.aliasCount).toBeGreaterThan(0);
    // Aliases are not exposed in API response
    expect(term.aliases).toBeUndefined();
  });
});

describe("POST /api/v1/taxonomy/normalize", () => {
  async function postNormalize(body: unknown): Promise<Response> {
    const { POST } = await import("@/app/api/v1/taxonomy/normalize/route");
    const request = new NextRequest("http://localhost/api/v1/taxonomy/normalize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(request);
  }

  it("normalizes 'agm' to VRLA", async () => {
    const res = await postNormalize({ term: "agm" });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.matched).toBe(true);
    expect(data.result.canonical).toBe("VRLA");
    expect(data.result.mapTo.value).toBe("VRLA");
  });

  it("returns suggestions for unknown terms", async () => {
    const res = await postNormalize({ term: "quantum" });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.matched).toBe(false);
  });

  it("returns 400 for missing term", async () => {
    const res = await postNormalize({});
    expect(res.status).toBe(400);
  });

  it("returns 400 for empty term", async () => {
    const res = await postNormalize({ term: "" });
    expect(res.status).toBe(400);
  });

  it("returns 400 for non-JSON body", async () => {
    const { POST } = await import("@/app/api/v1/taxonomy/normalize/route");
    const request = new NextRequest("http://localhost/api/v1/taxonomy/normalize", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "not json",
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.message).toBe("Invalid JSON body");
  });

  it("sets Cache-Control no-store", async () => {
    const res = await postNormalize({ term: "agm" });
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });
});
