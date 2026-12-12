/**
 * EBATT-238 Sprint 2 — tests for the recommendAtlasManufacturer tool.
 *
 * The tool is a thin wrapper over the Sprint-1 queryAtlasRecommendations
 * reader, so the query lib is mocked here (its own behaviour is covered by
 * recommendation-queries.test.ts). These tests assert the tool's output
 * shape + reasons, param pass-through, the Zod schema's limit cap / default
 * minConfidence, and registration in createAllTools' core set.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// server-only is a Next.js build guard imported transitively by the tools
// barrel (calculation-tools) — no-op it in the test runner.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/atlas/recommendation-queries", () => ({
  queryAtlasRecommendations: vi.fn(),
}));

import { queryAtlasRecommendations } from "@/lib/atlas/recommendation-queries";
import { createAtlasRecommendationTools } from "@/lib/ai/tools/atlas-recommendation-tools";
import { createAllTools } from "@/lib/ai/tools";
import {
  DEFAULT_MIN_CONFIDENCE,
  MAX_RECOMMENDATIONS,
  type AtlasRecommendation,
} from "@/lib/atlas/recommendation-types";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockedQuery = vi.mocked(queryAtlasRecommendations);

// Minimal AIEnv stub — the tool only touches env.DB, which the mocked query
// ignores. The cast keeps the test free of a full D1 fake (covered in Sprint 1).
const env = { DB: {} } as unknown as AIEnv;

function approvedRec(over: Partial<AtlasRecommendation> = {}): AtlasRecommendation {
  return {
    scoreId: "sc-1",
    manufacturerId: "mfr-1",
    manufacturerName: "Acme Cells",
    atlasStage: "approved",
    productId: null,
    productModel: null,
    chemistry: "lifepo4",
    scoreValue: 82,
    computedAt: "2026-05-30T00:00:00Z",
    components: [],
    evidence: { certificateCount: 0, referenceProjectCount: 0 },
    ...over,
  };
}

// The AI SDK tool exposes its Zod schema as `inputSchema`. Helper to read it
// without depending on the SDK's tool-type internals.
function inputSchema() {
  const t = createAtlasRecommendationTools(env)
    .recommendAtlasManufacturer as unknown as {
    inputSchema: { parse: (v: unknown) => Record<string, unknown> };
  };
  return t.inputSchema;
}

async function runExecute(input: Record<string, unknown>) {
  const t = createAtlasRecommendationTools(env)
    .recommendAtlasManufacturer as unknown as {
    execute: (args: unknown, opts: unknown) => Promise<unknown>;
  };
  return t.execute(input, {} as unknown);
}

describe("recommendAtlasManufacturer tool", () => {
  beforeEach(() => {
    mockedQuery.mockReset();
  });

  it('returns reason:"ok" with a non-empty array when approved matches exist', async () => {
    mockedQuery.mockResolvedValue([
      approvedRec({ manufacturerName: "Acme Cells", productModel: "ACME-48V", scoreValue: 82 }),
    ]);
    const out = (await runExecute({
      chemistry: "lifepo4",
      minConfidence: DEFAULT_MIN_CONFIDENCE,
      limit: MAX_RECOMMENDATIONS,
    })) as { reason: string; recommendations: unknown[]; message: string };
    expect(out.reason).toBe("ok");
    expect(out.recommendations).toHaveLength(1);
    expect(out.message).toContain("Acme Cells");
    expect(out.message).toContain("ACME-48V");
    expect(out.message).toContain("82/100");
  });

  it('returns reason:"no_approved_match" with [] and the explicit message when no match', async () => {
    mockedQuery.mockResolvedValue([]);
    const out = (await runExecute({
      minConfidence: DEFAULT_MIN_CONFIDENCE,
      limit: MAX_RECOMMENDATIONS,
    })) as { reason: string; recommendations: unknown[]; message: string };
    expect(out.reason).toBe("no_approved_match");
    expect(out.recommendations).toEqual([]);
    expect(out.message).toContain("No approved Atlas-backed recommendation");
  });

  it("passes application/chemistry/minConfidence/limit through to queryAtlasRecommendations", async () => {
    mockedQuery.mockResolvedValue([]);
    await runExecute({
      application: "substation_backup",
      chemistry: "lifepo4",
      minConfidence: 55,
      limit: 3,
    });
    expect(mockedQuery).toHaveBeenCalledTimes(1);
    expect(mockedQuery).toHaveBeenCalledWith(env.DB, {
      application: "substation_backup",
      chemistry: "lifepo4",
      minConfidence: 55,
      limit: 3,
    });
  });

  it("caps limit at MAX_RECOMMENDATIONS via the Zod schema", () => {
    const schema = inputSchema();
    expect(() =>
      schema.parse({ limit: MAX_RECOMMENDATIONS + 1 }),
    ).toThrow();
    const parsed = schema.parse({ limit: MAX_RECOMMENDATIONS });
    expect(parsed.limit).toBe(MAX_RECOMMENDATIONS);
  });

  it("defaults minConfidence to DEFAULT_MIN_CONFIDENCE when omitted", () => {
    const parsed = inputSchema().parse({});
    expect(parsed.minConfidence).toBe(DEFAULT_MIN_CONFIDENCE);
    expect(parsed.limit).toBe(MAX_RECOMMENDATIONS);
  });

  it('returns reason:"empty_kb" with a safe message when the query throws', async () => {
    mockedQuery.mockRejectedValue(new Error("no such table: atlas_confidence_scores"));
    const out = (await runExecute({
      minConfidence: DEFAULT_MIN_CONFIDENCE,
      limit: MAX_RECOMMENDATIONS,
    })) as { reason: string; recommendations: unknown[]; message: string };
    expect(out.reason).toBe("empty_kb");
    expect(out.recommendations).toEqual([]);
    expect(out.message).toContain("Atlas recommendation unavailable");
    expect(out.message).toContain("no such table");
  });

  it("is registered in createAllTools' core set for both anon and signed-in callers", () => {
    const anon = createAllTools(env, testActor());
    const signedIn = createAllTools(env, testActor("user-123"));
    expect(anon).toHaveProperty("recommendAtlasManufacturer");
    expect(signedIn).toHaveProperty("recommendAtlasManufacturer");
  });
});
