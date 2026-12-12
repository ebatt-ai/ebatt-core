/**
 * EBATT-239 Sprint 1 — tests for queryKbConfidenceInputs.
 *
 * Uses a hand-rolled D1Database fake (mirrors the recommendation-queries test
 * harness). The fake reproduces the real prepare/bind/first/all chain and the
 * documented SQL semantics: the manufacturer lookup honours the
 * `WHERE manufacturer_id = ? AND atlas_stage = ?` hard block, modal chemistry is
 * GROUP BY/ORDER BY COUNT DESC, and each KB table LEFT JOINs atlas_citations.
 * A `poisonMfr` injection mode returns a non-approved manufacturer row verbatim
 * — the only way to produce the leaked row the SQL WHERE can never emit, proving
 * the defence-in-depth TS hard block + log.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { queryKbConfidenceInputs } from "@/lib/atlas/kb-confidence-inputs-queries";
import { APPROVED_STAGE } from "@/lib/atlas/recommendation-types";

interface CitationCols {
  citation_id: string | null;
  source_url: string | null;
  source_class: string | null;
  content_type: string | null;
  retrieved_at: string | null;
  issuer_verified: number | null;
}

const NO_CITATION: CitationCols = {
  citation_id: null,
  source_url: null,
  source_class: null,
  content_type: null,
  retrieved_at: null,
  issuer_verified: null,
};

function citation(over: Partial<CitationCols> = {}): CitationCols {
  return {
    citation_id: "cit-1",
    source_url: "https://example.com/doc.pdf",
    source_class: "certifier",
    content_type: "certificate",
    retrieved_at: "2026-05-01T00:00:00Z",
    issuer_verified: 1,
    ...over,
  };
}

interface FakeMfr {
  manufacturer_id: string;
  name: string;
  atlas_stage: string;
}
interface FakeProduct {
  manufacturer_id: string;
  chemistry: string;
}
type FakeRefRow = CitationCols & {
  manufacturer_id: string;
  ref_project_id: string;
  project_name: string;
  deployment_year: number;
  application_type: string;
  country: string | null;
  chemistry_at_deployment: string;
};
type FakeCertRow = CitationCols & {
  manufacturer_id: string;
  certificate_id: string;
  cert_type: string;
  issuer: string;
  issued_date: string;
  expires_date: string | null;
  third_party_witnessed: number;
  document_url: string | null;
};
type FakeIncidentRow = CitationCols & {
  manufacturer_id: string;
  incident_id: string;
  severity: "catastrophic" | "major" | "minor";
  incident_date: string;
  country: string | null;
  description: string | null;
};

interface FakeCurationRow {
  manufacturer_id: string;
  tier: number | null;
  tier_set_by: string | null;
  tier_rationale: string | null;
  updated_at: string;
}

class FakeD1 {
  manufacturers: FakeMfr[] = [];
  products: FakeProduct[] = [];
  refProjects: FakeRefRow[] = [];
  certificates: FakeCertRow[] = [];
  incidents: FakeIncidentRow[] = [];
  /** EBATT-241: the operator-curated tier overlay row, or null (un-tiered). */
  curation: FakeCurationRow | null = null;
  /** When set, the manufacturer lookup returns this verbatim, bypassing WHERE. */
  poisonMfr?: FakeMfr;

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

  async first<T = unknown>(): Promise<T | null> {
    // EBATT-241: ordered BEFORE the atlas_manufacturers branch so the curation
    // read is never misrouted into the manufacturer lookup (defensive — the
    // curation FROM clause is `atlas_manufacturer_curation`, distinct from
    // `atlas_manufacturers`, but match the most specific table name first).
    if (this.sql.includes("atlas_manufacturer_curation")) {
      return (this.db.curation ?? null) as unknown as T;
    }
    if (this.sql.includes("atlas_manufacturers")) {
      if (this.db.poisonMfr) return this.db.poisonMfr as unknown as T;
      const [id, stage] = this.args as [string, string];
      const found = this.db.manufacturers.find(
        (m) => m.manufacturer_id === id && m.atlas_stage === stage,
      );
      return (found ?? null) as unknown as T;
    }
    if (this.sql.includes("atlas_products")) {
      // Modal chemistry: GROUP BY chemistry ORDER BY COUNT(*) DESC LIMIT 1.
      const id = this.args[0] as string;
      const counts = new Map<string, number>();
      for (const p of this.db.products) {
        if (p.manufacturer_id === id) {
          counts.set(p.chemistry, (counts.get(p.chemistry) ?? 0) + 1);
        }
      }
      if (counts.size === 0) return null;
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { chemistry: top } as unknown as T;
    }
    return null;
  }

  async all<T = unknown>(): Promise<{ results: T; success: boolean }> {
    const id = this.args[0] as string;
    if (this.sql.includes("atlas_reference_projects")) {
      return {
        results: this.db.refProjects.filter(
          (r) => r.manufacturer_id === id,
        ) as unknown as T,
        success: true,
      };
    }
    if (this.sql.includes("atlas_certificates")) {
      return {
        results: this.db.certificates.filter(
          (r) => r.manufacturer_id === id,
        ) as unknown as T,
        success: true,
      };
    }
    if (this.sql.includes("atlas_incidents")) {
      return {
        results: this.db.incidents.filter(
          (r) => r.manufacturer_id === id,
        ) as unknown as T,
        success: true,
      };
    }
    return { results: [] as unknown as T, success: true };
  }
}

function asDb(fake: FakeD1): D1Database {
  return fake as unknown as D1Database;
}

function approvedMfr(over: Partial<FakeMfr> = {}): FakeMfr {
  return {
    manufacturer_id: "mfr-1",
    name: "Acme Cells",
    atlas_stage: APPROVED_STAGE,
    ...over,
  };
}

describe("queryKbConfidenceInputs (EBATT-239 Sprint 1)", () => {
  let errSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    errSpy.mockRestore();
  });

  it("case 1: returns populated ref_projects/certificates/field_failures + modal chemistry incl. joined citation", async () => {
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];
    db.products = [
      { manufacturer_id: "mfr-1", chemistry: "lifepo4" },
      { manufacturer_id: "mfr-1", chemistry: "lifepo4" },
      { manufacturer_id: "mfr-1", chemistry: "nmc" },
    ];
    db.refProjects = [
      {
        manufacturer_id: "mfr-1",
        ref_project_id: "rp-1",
        project_name: "Grid Site A",
        deployment_year: 2023,
        application_type: "substation_backup",
        country: "US",
        chemistry_at_deployment: "lifepo4",
        ...citation({ citation_id: "cit-rp" }),
      },
    ];
    db.certificates = [
      {
        manufacturer_id: "mfr-1",
        certificate_id: "ct-1",
        cert_type: "ul_9540",
        issuer: "UL",
        issued_date: "2022-01-01",
        expires_date: "2027-01-01",
        third_party_witnessed: 1,
        document_url: "https://example.com/cert.pdf",
        ...citation({ citation_id: "cit-ct" }),
      },
    ];
    db.incidents = [
      {
        manufacturer_id: "mfr-1",
        incident_id: "in-1",
        severity: "minor",
        incident_date: "2024-06-01",
        country: "DE",
        description: "Thermal event, no injuries",
        ...citation({ citation_id: "cit-in" }),
      },
    ];

    const result = await queryKbConfidenceInputs(asDb(db), "mfr-1");
    expect(result).not.toBeNull();
    expect(result?.manufacturer_id).toBe("mfr-1");
    expect(result?.atlas_stage).toBe(APPROVED_STAGE);
    expect(result?.chemistry).toBe("lifepo4"); // modal (2× lifepo4 vs 1× nmc)
    expect(result?.reference_projects).toHaveLength(1);
    expect(result?.reference_projects[0].citation?.citation_id).toBe("cit-rp");
    expect(result?.reference_projects[0].citation?.issuer_verified).toBe(true);
    expect(result?.certificates).toHaveLength(1);
    expect(result?.certificates[0].third_party_witnessed).toBe(true);
    expect(result?.certificates[0].citation?.citation_id).toBe("cit-ct");
    expect(result?.field_failures).toHaveLength(1);
    expect(result?.field_failures[0].severity).toBe("minor");
    expect(result?.field_failures[0].citation?.citation_id).toBe("cit-in");
  });

  it("case 2: returns citation: null for a row whose citation_id is NULL (LEFT JOIN miss)", async () => {
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];
    db.refProjects = [
      {
        manufacturer_id: "mfr-1",
        ref_project_id: "rp-noc",
        project_name: "Uncited Site",
        deployment_year: 2021,
        application_type: "peak_shaving",
        country: null,
        chemistry_at_deployment: "nmc",
        ...NO_CITATION,
      },
    ];

    const result = await queryKbConfidenceInputs(asDb(db), "mfr-1");
    expect(result?.reference_projects).toHaveLength(1);
    expect(result?.reference_projects[0].citation).toBeNull();
    expect(result?.reference_projects[0].country).toBeNull();
  });

  it("case 3: returns empty arrays (not null) for an approved manufacturer with no KB rows", async () => {
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];

    const result = await queryKbConfidenceInputs(asDb(db), "mfr-1");
    expect(result).not.toBeNull();
    expect(result?.reference_projects).toEqual([]);
    expect(result?.certificates).toEqual([]);
    expect(result?.field_failures).toEqual([]);
    expect(result?.chemistry).toBeNull(); // no products
  });

  it("case 4: returns null for an unknown manufacturerId", async () => {
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];

    const result = await queryKbConfidenceInputs(asDb(db), "does-not-exist");
    expect(result).toBeNull();
    expect(errSpy).not.toHaveBeenCalled(); // unknown ≠ leak
  });

  it("case 5: returns null for an under_review manufacturer; logs the leak event if a row leaks (hard block)", async () => {
    // Normal SQL semantics: WHERE atlas_stage = 'approved' filters it out → null, no log.
    const normal = new FakeD1();
    normal.manufacturers = [
      approvedMfr({ manufacturer_id: "mfr-ur", atlas_stage: "under_review" }),
    ];
    const normalResult = await queryKbConfidenceInputs(asDb(normal), "mfr-ur");
    expect(normalResult).toBeNull();
    expect(errSpy).not.toHaveBeenCalled();

    // Defence-in-depth: a leaked non-approved row → drop + log, still null.
    const poisoned = new FakeD1();
    poisoned.poisonMfr = {
      manufacturer_id: "mfr-ur",
      name: "Shady Cells",
      atlas_stage: "under_review",
    };
    const poisonedResult = await queryKbConfidenceInputs(
      asDb(poisoned),
      "mfr-ur",
    );
    expect(poisonedResult).toBeNull();
    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(errSpy.mock.calls[0][0] as string);
    expect(logged.event).toBe("atlas_kb_confidence_unapproved_leak");
    expect(logged.manufacturer_id).toBe("mfr-ur");
    expect(logged.atlas_stage).toBe("under_review");
  });

  it("case 6: returns documented data gaps truthfully (years null, verified_user_evidence {0,null}); tier null only when un-curated", async () => {
    // EBATT-241: tier is now sourced from the curation overlay. With no curation
    // row (default), tier is null because the manufacturer is un-curated — NOT
    // because tier is permanently unsourced. years_operating + user_evidence
    // remain documented data gaps with no ebatt source.
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];

    const result = await queryKbConfidenceInputs(asDb(db), "mfr-1");
    expect(result?.manufacturer_tier).toBeNull(); // un-tiered (no curation row)
    expect(result?.manufacturer_years_operating).toBeNull();
    expect(result?.verified_user_evidence).toEqual({ count: 0, rating: null });
  });

  it("case 7 (EBATT-241): populates manufacturer_tier from the curation overlay when a tier is set", async () => {
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];
    db.curation = {
      manufacturer_id: "mfr-1",
      tier: 1,
      tier_set_by: "admin-1",
      tier_rationale: "Founding allowlist — established Tier-1 brand",
      updated_at: "2026-06-01T00:00:00Z",
    };

    const result = await queryKbConfidenceInputs(asDb(db), "mfr-1");
    expect(result?.manufacturer_tier).toBe(1);
  });

  it("case 8 (EBATT-241): returns manufacturer_tier null when no curation row exists (un-tiered default)", async () => {
    const db = new FakeD1();
    db.manufacturers = [approvedMfr()];
    db.curation = null;

    const result = await queryKbConfidenceInputs(asDb(db), "mfr-1");
    expect(result?.manufacturer_tier).toBeNull();
  });
});
