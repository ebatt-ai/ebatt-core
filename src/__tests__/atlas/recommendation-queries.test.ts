/**
 * EBATT-238 Sprint 1 — tests for queryAtlasRecommendations.
 *
 * Uses a hand-rolled D1Database fake. The fake emulates the documented SQL
 * semantics (approved-stage + minConfidence + chemistry/application filters,
 * score_value DESC / name ASC order, LIMIT) for the main SELECT so the query
 * behaviour is exercised, and a `rawScoreResult` injection mode that returns
 * arbitrary rows verbatim — the only way to produce the poisoned, non-approved
 * row the SQL WHERE can never emit, proving the defence-in-depth TS filter.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { queryAtlasRecommendations } from "@/lib/atlas/recommendation-queries";
import {
  APPROVED_STAGE,
  type AtlasComponentName,
} from "@/lib/atlas/recommendation-types";

interface FakeScore {
  score_id: string;
  manufacturer_id: string;
  manufacturer_name: string;
  atlas_stage: string;
  product_id: string | null;
  product_model: string | null;
  chemistry: string;
  score_value: number;
  computed_at: string;
  application_type?: string | null; // fake-only: emulates p.application_type
}

interface FakeComponent {
  score_id: string;
  component_name: AtlasComponentName;
  weight: number;
  contribution: number;
  evidence_count: number;
}

const COMPONENT_NAMES: AtlasComponentName[] = [
  "reference_projects",
  "compliance_certificates",
  "manufacturer_tier",
  "field_failure_record",
  "data_freshness",
  "verified_user_evidence",
];

function sixComponents(scoreId: string): FakeComponent[] {
  return COMPONENT_NAMES.map((name, i) => ({
    score_id: scoreId,
    component_name: name,
    weight: 0.1 + i * 0.05,
    contribution: i + 1,
    evidence_count: i,
  }));
}

class FakeD1 {
  scores: FakeScore[] = [];
  components: Record<string, FakeComponent[]> = {};
  certCounts: Record<string, number> = {};
  refCounts: Record<string, number> = {};
  /** When set, the main SELECT returns these verbatim, bypassing the filters. */
  rawScoreResult?: FakeScore[];

  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }
}

class FakeStatement {
  private args: unknown[] = [];
  constructor(
    private db: FakeD1,
    private sql: string,
  ) {}

  bind(...values: unknown[]) {
    this.args = values;
    return this;
  }

  async all<T = unknown>(): Promise<{ results: T; success: boolean }> {
    if (this.sql.includes("atlas_confidence_scores")) {
      const rows = this.db.rawScoreResult ?? this.runMainSelect();
      return { results: rows as unknown as T, success: true };
    }
    if (this.sql.includes("atlas_confidence_components")) {
      const scoreId = this.args[0] as string;
      return {
        results: (this.db.components[scoreId] ?? []) as unknown as T,
        success: true,
      };
    }
    return { results: [] as unknown as T, success: true };
  }

  async first<T = unknown>(): Promise<T | null> {
    const manufacturerId = this.args[0] as string;
    if (this.sql.includes("atlas_certificates")) {
      return { c: this.db.certCounts[manufacturerId] ?? 0 } as unknown as T;
    }
    if (this.sql.includes("atlas_reference_projects")) {
      return { c: this.db.refCounts[manufacturerId] ?? 0 } as unknown as T;
    }
    return null;
  }

  private runMainSelect(): FakeScore[] {
    // Bound order: APPROVED_STAGE, minConfidence, chem, chem, app, app, limit
    const [stage, minConf, chem, , app, , limit] = this.args as [
      string,
      number,
      string | null,
      string | null,
      string | null,
      string | null,
      number,
    ];
    return this.db.scores
      .filter(
        (r) =>
          r.atlas_stage === stage &&
          r.score_value >= minConf &&
          (chem === null || r.chemistry === chem) &&
          (app === null || (r.application_type ?? null) === app),
      )
      .sort((a, b) =>
        b.score_value !== a.score_value
          ? b.score_value - a.score_value
          : a.manufacturer_name.localeCompare(b.manufacturer_name),
      )
      .slice(0, limit);
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

function approvedScore(over: Partial<FakeScore> = {}): FakeScore {
  return {
    score_id: "sc-1",
    manufacturer_id: "mfr-1",
    manufacturer_name: "Acme Cells",
    atlas_stage: APPROVED_STAGE,
    product_id: null,
    product_model: null,
    chemistry: "lifepo4",
    score_value: 80,
    computed_at: "2026-05-30T00:00:00Z",
    ...over,
  };
}

describe("queryAtlasRecommendations — hard block (PRD §7 #1)", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    errSpy.mockRestore();
  });

  it("returns only approved manufacturers when the table also holds under_review/dormant/rejected", async () => {
    const db = new FakeD1();
    db.scores = [
      approvedScore({ score_id: "ok", manufacturer_id: "m-ok" }),
      approvedScore({
        score_id: "ur",
        manufacturer_id: "m-ur",
        atlas_stage: "under_review",
        score_value: 95,
      }),
      approvedScore({
        score_id: "dm",
        manufacturer_id: "m-dm",
        atlas_stage: "dormant",
        score_value: 90,
      }),
      approvedScore({
        score_id: "rj",
        manufacturer_id: "m-rj",
        atlas_stage: "rejected",
        score_value: 99,
      }),
    ];
    const recs = await queryAtlasRecommendations(asDb(db), {});
    expect(recs).toHaveLength(1);
    expect(recs[0].scoreId).toBe("ok");
    expect(recs[0].atlasStage).toBe(APPROVED_STAGE);
  });

  it("drops AND logs a poisoned non-approved row even if the DB returns it (defence-in-depth)", async () => {
    const db = new FakeD1();
    // SQL can never emit this; inject it raw to exercise the TS filter.
    db.rawScoreResult = [
      approvedScore({
        score_id: "poison",
        atlas_stage: "under_review",
      }),
    ];
    const recs = await queryAtlasRecommendations(asDb(db), {});
    expect(recs).toHaveLength(0);
    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(errSpy.mock.calls[0][0] as string);
    expect(logged.event).toBe("atlas_recommendation_unapproved_leak");
    expect(logged.score_id).toBe("poison");
    expect(logged.atlas_stage).toBe("under_review");
  });

  it("excludes approved rows below minConfidence", async () => {
    const db = new FakeD1();
    db.scores = [
      approvedScore({ score_id: "low", score_value: 30 }),
      approvedScore({ score_id: "high", manufacturer_id: "m-2", score_value: 70 }),
    ];
    const recs = await queryAtlasRecommendations(asDb(db), { minConfidence: 40 });
    expect(recs.map((r) => r.scoreId)).toEqual(["high"]);
  });

  it("orders by score_value DESC, tie-broken by manufacturer name ASC", async () => {
    const db = new FakeD1();
    db.scores = [
      approvedScore({ score_id: "b", manufacturer_name: "Bravo", score_value: 80 }),
      approvedScore({ score_id: "a", manufacturer_name: "Alpha", score_value: 80 }),
      approvedScore({ score_id: "c", manufacturer_name: "Charlie", score_value: 90 }),
    ];
    const recs = await queryAtlasRecommendations(asDb(db), {});
    expect(recs.map((r) => r.scoreId)).toEqual(["c", "a", "b"]);
  });

  it("resolves the owning manufacturer for a product-level score", async () => {
    const db = new FakeD1();
    // manufacturer_id/name are resolved by the SQL join; product fields present.
    db.scores = [
      approvedScore({
        score_id: "prod-sc",
        product_id: "p-1",
        product_model: "ACME-48V-100",
        manufacturer_id: "owner-mfr",
        manufacturer_name: "Owner Mfr",
        application_type: "substation_backup",
      }),
    ];
    const recs = await queryAtlasRecommendations(asDb(db), {
      application: "substation_backup",
    });
    expect(recs).toHaveLength(1);
    expect(recs[0].manufacturerId).toBe("owner-mfr");
    expect(recs[0].productId).toBe("p-1");
    expect(recs[0].productModel).toBe("ACME-48V-100");
  });

  it("attaches all 6 components plus certificate and reference-project counts", async () => {
    const db = new FakeD1();
    db.scores = [approvedScore({ score_id: "sc-x", manufacturer_id: "m-x" })];
    db.components["sc-x"] = sixComponents("sc-x");
    db.certCounts["m-x"] = 3;
    db.refCounts["m-x"] = 5;
    const recs = await queryAtlasRecommendations(asDb(db), {});
    expect(recs).toHaveLength(1);
    expect(recs[0].components).toHaveLength(6);
    expect(recs[0].components.map((c) => c.componentName).sort()).toEqual(
      [...COMPONENT_NAMES].sort(),
    );
    expect(recs[0].evidence.certificateCount).toBe(3);
    expect(recs[0].evidence.referenceProjectCount).toBe(5);
  });

  it("returns [] when no approved row clears the threshold", async () => {
    const db = new FakeD1();
    db.scores = [
      approvedScore({ score_id: "ur", atlas_stage: "under_review", score_value: 99 }),
    ];
    const recs = await queryAtlasRecommendations(asDb(db), { minConfidence: 40 });
    expect(recs).toEqual([]);
  });
});
