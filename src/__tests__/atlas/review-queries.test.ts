/**
 * EBATT-242 Sprint 1 — tests for the Atlas review queries.
 *
 * Uses a hand-rolled D1Database fake (mirrors the manufacturer-curation test
 * harness shape: prepare/bind/all/first/run + asDb). The fake models four
 * tables — atlas_manufacturers, atlas_products, atlas_certificates,
 * atlas_review_decisions — and routes by SQL fingerprint so it can exercise the
 * real listManufacturersForReview semantics: the per-row "hide latest reject"
 * correlated subquery, the name filter, and the product/certificate counts.
 * insertReviewDecision's append-only INSERT lands in the decisions array.
 * computeDataQualityFlags is pure and tested without the DB.
 */
import { describe, it, expect, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  listManufacturersForReview,
  computeDataQualityFlags,
  insertReviewDecision,
} from "@/lib/atlas/review-queries";

interface MfrRow {
  manufacturer_id: string;
  name: string;
  country: string | null;
  region: string | null;
  atlas_stage: string;
  source_balance_satisfied: number;
  created_at: string;
}
interface DecisionRow {
  decision_id: string;
  manufacturer_id: string;
  reviewer_user_id: string;
  reviewer_email: string;
  decision: string;
  reason: string | null;
  source_balance_at_decision: number;
  composite_at_decision: number | null;
  decided_at: string;
}

class FakeD1 {
  manufacturers: MfrRow[] = [];
  products: Array<{ manufacturer_id: string }> = [];
  certificates: Array<{ manufacturer_id: string }> = [];
  decisions: DecisionRow[] = [];

  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }

  private latestDecision(mfrId: string): string {
    const ds = this.decisions
      .filter((d) => d.manufacturer_id === mfrId)
      .sort((a, b) => b.decided_at.localeCompare(a.decided_at));
    return ds.length ? ds[0].decision : "none";
  }

  matching(stage: string, like: string | null): MfrRow[] {
    const needle = like ? like.replace(/%/g, "").toLowerCase() : null;
    return this.manufacturers
      .filter((m) => m.atlas_stage === stage)
      .filter((m) => needle === null || m.name.toLowerCase().includes(needle))
      .filter((m) => this.latestDecision(m.manufacturer_id) !== "reject")
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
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

  async all<T = unknown>(): Promise<{ results: T[] }> {
    // listManufacturersForReview main SELECT: bind(stage, like, pageSize, offset)
    const [stage, like, pageSize, offset] = this.args as [
      string,
      string | null,
      number,
      number,
    ];
    const page = this.db.matching(stage, like).slice(offset, offset + pageSize);
    const results = page.map((m) => ({
      ...m,
      product_count: this.db.products.filter(
        (p) => p.manufacturer_id === m.manufacturer_id,
      ).length,
      certificate_count: this.db.certificates.filter(
        (c) => c.manufacturer_id === m.manufacturer_id,
      ).length,
    }));
    return { results: results as unknown as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    // listManufacturersForReview COUNT: bind(stage, like)
    const [stage, like] = this.args as [string, string | null];
    return { n: this.db.matching(stage, like).length } as unknown as T;
  }

  async run(): Promise<{ success: boolean }> {
    // insertReviewDecision INSERT INTO atlas_review_decisions (...)
    const [
      decision_id,
      manufacturer_id,
      reviewer_user_id,
      reviewer_email,
      decision,
      reason,
      source_balance_at_decision,
      composite_at_decision,
      decided_at,
    ] = this.args as [
      string,
      string,
      string,
      string,
      string,
      string | null,
      number,
      number | null,
      string,
    ];
    this.db.decisions.push({
      decision_id,
      manufacturer_id,
      reviewer_user_id,
      reviewer_email,
      decision,
      reason,
      source_balance_at_decision,
      composite_at_decision,
      decided_at,
    });
    return { success: true };
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

function mfr(id: string, over: Partial<MfrRow> = {}): MfrRow {
  return {
    manufacturer_id: id,
    name: id,
    country: "DE",
    region: "EU",
    atlas_stage: "under_review",
    source_balance_satisfied: 1,
    created_at: "2026-06-01T00:00:00.000Z",
    ...over,
  };
}

describe("review-queries (EBATT-242 Sprint 1)", () => {
  it("case 1: returns under_review manufacturers with product/cert counts when stage=under_review", async () => {
    const db = new FakeD1();
    db.manufacturers.push(mfr("mfr-a", { name: "Hoppecke" }));
    db.products.push({ manufacturer_id: "mfr-a" }, { manufacturer_id: "mfr-a" });
    db.certificates.push(
      { manufacturer_id: "mfr-a" },
      { manufacturer_id: "mfr-a" },
      { manufacturer_id: "mfr-a" },
    );

    const { items, total } = await listManufacturersForReview(
      asDb(db),
      "under_review",
      undefined,
      1,
      20,
    );
    expect(total).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0].manufacturer_id).toBe("mfr-a");
    expect(items[0].product_count).toBe(2);
    expect(items[0].certificate_count).toBe(3);
  });

  it("case 2: hides a manufacturer whose latest decision is reject", async () => {
    const db = new FakeD1();
    db.manufacturers.push(mfr("mfr-a"), mfr("mfr-b"));
    db.decisions.push({
      decision_id: "d1",
      manufacturer_id: "mfr-b",
      reviewer_user_id: "u1",
      reviewer_email: "u1@e.ai",
      decision: "reject",
      reason: "bad data",
      source_balance_at_decision: 1,
      composite_at_decision: null,
      decided_at: "2026-06-02T00:00:00.000Z",
    });

    const { items, total } = await listManufacturersForReview(
      asDb(db),
      "under_review",
      undefined,
      1,
      20,
    );
    expect(total).toBe(1);
    expect(items.map((i) => i.manufacturer_id)).toEqual(["mfr-a"]);
  });

  it("case 3: re-surfaces a manufacturer whose latest decision is approve (after a prior reject)", async () => {
    const db = new FakeD1();
    db.manufacturers.push(mfr("mfr-b"));
    db.decisions.push(
      {
        decision_id: "d1",
        manufacturer_id: "mfr-b",
        reviewer_user_id: "u1",
        reviewer_email: "u1@e.ai",
        decision: "reject",
        reason: "earlier reject",
        source_balance_at_decision: 1,
        composite_at_decision: null,
        decided_at: "2026-06-02T00:00:00.000Z",
      },
      {
        decision_id: "d2",
        manufacturer_id: "mfr-b",
        reviewer_user_id: "u1",
        reviewer_email: "u1@e.ai",
        decision: "approve",
        reason: null,
        source_balance_at_decision: 1,
        composite_at_decision: 42,
        decided_at: "2026-06-03T00:00:00.000Z",
      },
    );

    const { items, total } = await listManufacturersForReview(
      asDb(db),
      "under_review",
      undefined,
      1,
      20,
    );
    expect(total).toBe(1);
    expect(items.map((i) => i.manufacturer_id)).toEqual(["mfr-b"]);
  });

  it("case 4: filters by name when q is provided", async () => {
    const db = new FakeD1();
    db.manufacturers.push(
      mfr("mfr-a", { name: "Hoppecke" }),
      mfr("mfr-b", { name: "EnerSys" }),
    );

    const { items, total } = await listManufacturersForReview(
      asDb(db),
      "under_review",
      "%Hopp%",
      1,
      20,
    );
    expect(total).toBe(1);
    expect(items.map((i) => i.name)).toEqual(["Hoppecke"]);
  });

  it("case 5: computes placeholder_issuer + missing_issued_date + null_expires_date flags in computeDataQualityFlags", () => {
    const flags = computeDataQualityFlags({
      source_balance_satisfied: 1,
      products: [],
      certificates: [
        {
          certificate_id: "cert-1",
          issuer: "<UNKNOWN>",
          issued_date: "1970-01-01", // legacy pre-backfill epoch row still flags (EBATT-243)
          expires_date: null,
        },
      ],
    });
    const codes = flags.map((f) => f.code);
    expect(codes).toContain("placeholder_issuer");
    expect(codes).toContain("missing_issued_date");
    expect(codes).toContain("null_expires_date");
    expect(codes).not.toContain("source_balance_unsatisfied");
  });

  it("case 5b: emits missing_issued_date when issued_date is null (EBATT-243)", () => {
    const flags = computeDataQualityFlags({
      source_balance_satisfied: 1,
      products: [],
      certificates: [
        {
          certificate_id: "cert-1",
          issuer: "TUV Rheinland",
          issued_date: null,
          expires_date: "2030-01-01",
        },
      ],
    });
    const dateFlags = flags.filter((f) => f.code === "missing_issued_date");
    expect(dateFlags).toHaveLength(1);
    expect(dateFlags[0].severity).toBe("warn");
    expect(dateFlags[0].ref).toBe("cert-1");
    expect(dateFlags[0].message).toContain("has no issued_date");
  });

  it("case 5c: emits NO date flag for a real issued_date (EBATT-243)", () => {
    const flags = computeDataQualityFlags({
      source_balance_satisfied: 1,
      products: [],
      certificates: [
        {
          certificate_id: "cert-1",
          issuer: "TUV Rheinland",
          issued_date: "2023-04-01",
          expires_date: null,
        },
      ],
    });
    const codes = flags.map((f) => f.code);
    expect(codes).not.toContain("missing_issued_date");
    // other flags on the same cert are unaffected
    expect(codes).toContain("null_expires_date");
    expect(codes).not.toContain("placeholder_issuer");
  });

  it("case 6: inserts an append-only decision row with reviewer id/email/reason/decided_at", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-05T08:00:00.000Z"));
    try {
      const db = new FakeD1();
      const row = await insertReviewDecision(asDb(db), {
        manufacturerId: "mfr-a",
        decision: "reject",
        reason: "placeholder issuers across all certs",
        reviewerUserId: "user-42",
        reviewerEmail: "reviewer@ethospower.ai",
        sourceBalance: 1,
        composite: null,
      });

      expect(db.decisions).toHaveLength(1);
      const stored = db.decisions[0];
      expect(stored.manufacturer_id).toBe("mfr-a");
      expect(stored.reviewer_user_id).toBe("user-42");
      expect(stored.reviewer_email).toBe("reviewer@ethospower.ai");
      expect(stored.reason).toBe("placeholder issuers across all certs");
      expect(stored.decision).toBe("reject");
      expect(stored.decided_at).toBe("2026-06-05T08:00:00.000Z");
      // Function returns the persisted row with a generated decision_id.
      expect(row.decision_id).toBeTruthy();
      expect(row.decided_at).toBe("2026-06-05T08:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });
});
