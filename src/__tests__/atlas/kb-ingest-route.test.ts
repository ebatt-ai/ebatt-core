/**
 * EBATT-236 Sprint 4 — tests for the KB-ingest write-path.
 *
 * Two blocks:
 *  A. Route — mirrors src/__tests__/api/atlas-ingest-route.test.ts: real
 *     verifyAtlasIngestSignature + real Zod + a MOCKED insertKbDump, stubbed
 *     D1 ({ prepare: vi.fn() }). Covers spec §5 Sprint-4 cases #1,#3-#8.
 *  B. Writer — a capturing fake D1 that records prepare(sql)/bind(args)/run()
 *     so we can assert SQL, FK-declaration order, INSERT OR REPLACE, and
 *     deterministic per-table counts. Covers #2 (idempotency), #9 (FK order),
 *     #10 (audit_log).
 *
 * Honest-mapping note (precedent: EBATT-235 omitted its test #9): the eBatt.ai
 * suite runs against MOCKED D1 — there is no real sqlite/FK engine. Spec test
 * #11 (a certificate whose manufacturer is absent surfacing a real FK error)
 * and the literal persisted-row-count form of #2 CANNOT be tested here; they
 * are deferred to the §8.3 post-deploy smoke. The writer block proves the
 * statement ORDER that makes FKs satisfiable, not the database's enforcement.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { KbIngestDump } from "@/lib/atlas/kb-ingest-schema";

vi.mock("@/lib/atlas/kb-writer", () => ({
  insertKbDump: vi.fn(),
}));

import { insertKbDump } from "@/lib/atlas/kb-writer";
// Type-only (erased at compile time, so it does not defeat the vi.mock above) —
// EBATT-492 uses it to pin ZERO_COUNTS as shape-complete against KbInsertResult.
import type { KbInsertResult } from "@/lib/atlas/kb-writer";

const mockInsert = insertKbDump as ReturnType<typeof vi.fn>;

// --- constants ---

const TEST_SECRET = "test-secret-32-bytes-hex-or-longer-do-not-use-in-prod";
const NOW_SEC = Math.floor(Date.now() / 1000);
const HEX64 = "a".repeat(64);

const ZERO_COUNTS = {
  citations: 0,
  evidence_chunks: 0,
  manufacturers: 0,
  products: 0,
  certificates: 0,
  reference_projects: 0,
  incidents: 0,
  confidence_scores: 0,
  confidence_components: 0,
  audit_log: 0,
  // EBATT-492 — KbInsertResult gained two fields; a mocked result must stay
  // shape-complete or the route's spread would surface `undefined`.
  product_discharge_rates: 0,
  product_discharge_rates_skipped: [] as string[],
  // EBATT-493 — two more, same reason.
  product_curation_prefill: 0,
  product_curation_prefill_skipped: [] as string[],
};

// --- helpers ---

const encoder = new TextEncoder();

async function signRequest(
  body: string,
  ts: number = NOW_SEC,
  secret: string = TEST_SECRET,
): Promise<{ ts: number; sig: string }> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${ts}\n${body}`),
  );
  const sig = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { ts, sig };
}

function buildComponents(): KbIngestDump["confidence_scores"][number]["components"] {
  return [
    { component_name: "reference_projects", weight: 0.3, contribution: 21, evidence_count: 2 },
    { component_name: "compliance_certificates", weight: 0.2, contribution: 14, evidence_count: 1 },
    { component_name: "manufacturer_tier", weight: 0.15, contribution: 9, evidence_count: 1 },
    { component_name: "field_failure_record", weight: 0.15, contribution: 12, evidence_count: 0 },
    { component_name: "data_freshness", weight: 0.1, contribution: 8, evidence_count: 1 },
    { component_name: "verified_user_evidence", weight: 0.1, contribution: 8, evidence_count: 1 },
  ];
}

function buildDump(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    run_id: "kb-run-001",
    citations: [
      {
        citation_id: HEX64,
        source_url: "https://example.com/cert.pdf",
        source_class: "certifier",
        content_type: "certificate",
        retrieved_at: "2026-05-30T00:00:00Z",
        issuer_verified: true,
      },
    ],
    confidence_scores: [
      {
        score_id: "score-1",
        manufacturer_id: "mfr-1",
        score_value: 72.5,
        chemistry: "lifepo4",
        computed_at: "2026-05-30T00:00:00Z",
        next_decay_check: "2026-08-30T00:00:00Z",
        components: buildComponents(),
      },
    ],
    ...overrides,
  };
}

function buildRequest(
  body: string,
  sig: string | null,
  ts: string | null,
): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (sig !== null) headers["x-atlas-signature"] = sig;
  if (ts !== null) headers["x-atlas-timestamp"] = ts;
  return new NextRequest("https://ebatt.ai/api/v1/admin/atlas-ingest/kb", {
    method: "POST",
    body,
    headers,
  });
}

function setCloudflareEnv(overrides: Record<string, unknown> = {}): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: {
      DB: { prepare: vi.fn() },
      ATLAS_INGEST_SECRET: TEST_SECRET,
      ...overrides,
    },
  };
}

describe("POST /api/v1/admin/atlas-ingest/kb (route)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setCloudflareEnv();
    mockInsert.mockResolvedValue({ ...ZERO_COUNTS });
  });

  it("1. valid signed dump → 200 with run_id + per-table inserted counts", async () => {
    mockInsert.mockResolvedValueOnce({
      ...ZERO_COUNTS,
      citations: 1,
      confidence_scores: 1,
      confidence_components: 6,
    });
    const body = JSON.stringify(buildDump());
    const { sig } = await signRequest(body);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(NOW_SEC)));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.run_id).toBe("kb-run-001");
    expect(data.result.inserted.citations).toBe(1);
    expect(data.result.inserted.confidence_scores).toBe(1);
    expect(data.result.inserted.confidence_components).toBe(6);
    expect(mockInsert).toHaveBeenCalledOnce();
  });

  it("3. wrong secret → 401, reason bad_signature", async () => {
    const body = JSON.stringify(buildDump());
    const { sig } = await signRequest(body, NOW_SEC, "the-wrong-secret-entirely");
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(NOW_SEC)));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.details.reason).toBe("bad_signature");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("4. missing x-atlas-signature → 401, reason missing_headers", async () => {
    const body = JSON.stringify(buildDump());
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, null, String(NOW_SEC)));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.details.reason).toBe("missing_headers");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("5. 10-minute-old timestamp → 401, reason stale_timestamp", async () => {
    const staleTs = NOW_SEC - 600;
    const body = JSON.stringify(buildDump());
    const { sig } = await signRequest(body, staleTs);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(staleTs)));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.details.reason).toBe("stale_timestamp");
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("6. component_name 'field_reports' → 400 with issues (real Zod)", async () => {
    const badComponents = buildComponents();
    (badComponents[0] as { component_name: string }).component_name = "field_reports";
    const body = JSON.stringify(
      buildDump({
        confidence_scores: [
          {
            score_id: "score-1",
            manufacturer_id: "mfr-1",
            score_value: 72.5,
            chemistry: "lifepo4",
            computed_at: "2026-05-30T00:00:00Z",
            next_decay_check: "2026-08-30T00:00:00Z",
            components: badComponents,
          },
        ],
      }),
    );
    const { sig } = await signRequest(body);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(NOW_SEC)));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.details.issues.length).toBeGreaterThan(0);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("7. body > 10MB → 413", async () => {
    const bigBody = "x".repeat(11 * 1024 * 1024);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(bigBody, "0".repeat(64), String(NOW_SEC)));
    expect(res.status).toBe(413);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("8. ATLAS_INGEST_SECRET unset → 503, message 'Service not configured'", async () => {
    setCloudflareEnv({ ATLAS_INGEST_SECRET: undefined });
    const body = JSON.stringify(buildDump());
    const { sig } = await signRequest(body);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(NOW_SEC)));
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error.message).toMatch(/Service not configured/i);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it("EBATT-492 #1. ZERO_COUNTS stays shape-complete against KbInsertResult (both new fields)", () => {
    // Compile-time half: this assignment fails typecheck if KbInsertResult gains a
    // field ZERO_COUNTS lacks. Runtime half: the two new fields are present.
    const shapeComplete: KbInsertResult = { ...ZERO_COUNTS };
    expect(shapeComplete.product_discharge_rates).toBe(0);
    expect(shapeComplete.product_discharge_rates_skipped).toEqual([]);
  });

  it("EBATT-492 #9. returns product_discharge_rates + _skipped inside `inserted` on the 2xx path", async () => {
    mockInsert.mockResolvedValueOnce({
      ...ZERO_COUNTS,
      product_discharge_rates: 4,
      product_discharge_rates_skipped: ["prod-already-reviewed"],
    });
    const body = JSON.stringify(
      buildDump({
        product_discharge_rates: [
          {
            atlas_product_id: "prod-clean",
            rates: [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 }],
          },
        ],
      }),
    );
    const { sig } = await signRequest(body);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(NOW_SEC)));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.inserted.product_discharge_rates).toBe(4);
    expect(data.result.inserted.product_discharge_rates_skipped).toEqual([
      "prod-already-reviewed",
    ]);
  });

  it("EBATT-493 #1. ZERO_COUNTS stays shape-complete against KbInsertResult (both prefill fields)", () => {
    const shapeComplete: KbInsertResult = { ...ZERO_COUNTS };
    expect(shapeComplete.product_curation_prefill).toBe(0);
    expect(shapeComplete.product_curation_prefill_skipped).toEqual([]);
  });

  it("EBATT-493 #2. returns product_curation_prefill + _skipped inside `inserted` on the 2xx path", async () => {
    mockInsert.mockResolvedValueOnce({
      ...ZERO_COUNTS,
      product_curation_prefill: 2,
      product_curation_prefill_skipped: ["prod-reviewer-owned"],
    });
    const body = JSON.stringify(
      buildDump({
        product_curation_prefill: [
          { atlas_product_id: "prod-clean", cell_count: 6, width_mm: 173.99 },
        ],
      }),
    );
    const { sig } = await signRequest(body);
    const { POST } = await import("@/app/api/v1/admin/atlas-ingest/kb/route");
    const res = await POST(buildRequest(body, sig, String(NOW_SEC)));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.inserted.product_curation_prefill).toBe(2);
    expect(data.result.inserted.product_curation_prefill_skipped).toEqual([
      "prod-reviewer-owned",
    ]);
  });
});

// --- Writer block: capturing fake D1 (no real sqlite) ---

interface Captured {
  sql: string;
  args: unknown[];
}

/** EBATT-492 — a stored atlas_product_discharge_rates row, all six columns. */
interface DischargeRow {
  atlas_product_id: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
  entered_by: string;
  entered_at: string;
}

/**
 * EBATT-493 — a stored atlas_product_curation row, all 15 columns of migration
 * 0066:51-67. The five reviewer-owned columns are carried explicitly so the tests can
 * assert they are untouched rather than merely absent from an assertion.
 */
interface CurationStoreRow {
  atlas_product_id: string;
  cell_count: number | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  weight_kg: number | null;
  design_life_years: number | null;
  product_range: string | null;
  corrected_nominal_voltage: number | null;
  corrected_capacity_ah: number | null;
  chemistry_mapped: string | null;
  chemistry_confirmed: number;
  notes: string | null;
  updated_by: string;
  updated_at: string;
}

/** A curation row with every column at its table default, then the overrides. */
function curationRow(
  atlas_product_id: string,
  overrides: Partial<CurationStoreRow> = {},
): CurationStoreRow {
  return {
    atlas_product_id,
    cell_count: null,
    length_mm: null,
    width_mm: null,
    height_mm: null,
    weight_kg: null,
    design_life_years: null,
    product_range: null,
    corrected_nominal_voltage: null,
    corrected_capacity_ah: null,
    chemistry_mapped: null,
    chemistry_confirmed: 0, // NOT NULL DEFAULT 0
    notes: null,
    updated_by: "atlas-extraction",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/**
 * EBATT-492 — the fake gained three things the guarded discharge-rate branch needs
 * and the append-only recorder did not have: db.batch(), stmt.first(), and an actual
 * row store so the clobber guard has something to answer out of. `captured` keeps its
 * original append-only semantics, so every pre-existing assertion is untouched.
 *
 * first() is SQL-dispatched, copied from curation-queries.test.ts:64-80 rather than
 * reinvented: a table-blind first() would never consult the bound entered_by argument,
 * so the cases proving the guard does NOT over-trigger would pass while asserting
 * nothing.
 */
function fakeD1(
  seedRows: DischargeRow[] = [],
  seedCuration: CurationStoreRow[] = [],
): {
  db: {
    prepare: (sql: string) => unknown;
    batch: (stmts: unknown[]) => Promise<{ success: boolean }[]>;
  };
  captured: Captured[];
  discharge: DischargeRow[];
  curation: CurationStoreRow[];
} {
  const captured: Captured[] = [];
  const discharge: DischargeRow[] = seedRows.map((r) => ({ ...r }));
  // EBATT-493 — the curation store. Models the COALESCE upsert's merge semantics, so
  // "an omitted field never clears a known value" is proved against a store rather
  // than inferred from the bound NULL.
  const curation: CurationStoreRow[] = seedCuration.map((r) => ({ ...r }));

  function applyWrite(sql: string, args: unknown[]): void {
    if (sql.startsWith("DELETE FROM atlas_product_discharge_rates")) {
      // Models the entered_by predicate as well as the id predicate — it is the
      // load-bearing half (a reviewer row must survive this DELETE).
      const [id, enteredBy] = args as [string, string];
      for (let i = discharge.length - 1; i >= 0; i -= 1) {
        if (
          discharge[i].atlas_product_id === id &&
          discharge[i].entered_by === enteredBy
        ) {
          discharge.splice(i, 1);
        }
      }
    } else if (sql.startsWith("INSERT INTO atlas_product_discharge_rates")) {
      const [id, ev, dm, amps, by, at] = args as [
        string,
        number,
        number,
        number,
        string,
        string,
      ];
      discharge.push({
        atlas_product_id: id,
        end_voltage_vpc: ev,
        duration_minutes: dm,
        amps,
        entered_by: by,
        entered_at: at,
      });
    } else if (sql.startsWith("INSERT INTO atlas_product_curation")) {
      // The writer's 10-column INSERT, in bind order.
      const [id, cell, len, wid, hei, wt, life, range, by, at] = args as [
        string,
        number | null,
        number | null,
        number | null,
        number | null,
        number | null,
        number | null,
        string | null,
        string,
        string,
      ];
      const incoming = {
        cell_count: cell,
        length_mm: len,
        width_mm: wid,
        height_mm: hei,
        weight_kg: wt,
        design_life_years: life,
        product_range: range,
      };
      const existing = curation.find((r) => r.atlas_product_id === id);
      if (!existing) {
        curation.push(curationRow(id, { ...incoming, updated_by: by, updated_at: at }));
        return;
      }
      // ON CONFLICT DO UPDATE SET <col> = COALESCE(excluded.<col>, stored.<col>).
      // The five reviewer-owned columns are deliberately NOT assignable here, which
      // is precisely the production SET list's omission this fake must reproduce.
      for (const [col, value] of Object.entries(incoming)) {
        if (value !== null) {
          (existing as unknown as Record<string, unknown>)[col] = value;
        }
      }
      existing.updated_by = by;
      existing.updated_at = at;
    }
  }

  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          captured.push({ sql, args });
          return stmt;
        },
        first<T = unknown>(): Promise<T | null> {
          if (sql.includes("FROM atlas_product_discharge_rates")) {
            const [id, machineIdentity] = bound as [string, string];
            const hit = discharge.some(
              (r) =>
                r.atlas_product_id === id && r.entered_by !== machineIdentity,
            );
            return Promise.resolve(hit ? ({ found: 1 } as unknown as T) : null);
          }
          if (sql.includes("FROM atlas_product_curation")) {
            // EBATT-493 ownership guard. SQL-dispatched and argument-aware for the
            // same reason as the block above: a table-blind first() would never
            // consult the bound updated_by, so the cases proving the guard does NOT
            // over-trigger would pass while asserting nothing.
            const [id, machineIdentity] = bound as [string, string];
            const hit = curation.some(
              (r) => r.atlas_product_id === id && r.updated_by !== machineIdentity,
            );
            return Promise.resolve(hit ? ({ found: 1 } as unknown as T) : null);
          }
          return Promise.resolve(null);
        },
        run() {
          applyWrite(sql, bound);
          return Promise.resolve({ success: true, meta: {} });
        },
        applyWrite() {
          applyWrite(sql, bound);
        },
      };
      return stmt;
    },
    batch(stmts: unknown[]) {
      for (const s of stmts) (s as { applyWrite: () => void }).applyWrite();
      return Promise.resolve(stmts.map(() => ({ success: true })));
    },
  };
  return { db, captured, discharge, curation };
}

import { kbIngestDumpSchema } from "@/lib/atlas/kb-ingest-schema";

async function realWriter() {
  const actual = await vi.importActual<typeof import("@/lib/atlas/kb-writer")>(
    "@/lib/atlas/kb-writer",
  );
  return actual.insertKbDump;
}

function validatedDump(input: Record<string, unknown>): KbIngestDump {
  const parsed = kbIngestDumpSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error("test dump failed validation: " + JSON.stringify(parsed.error.issues));
  }
  return parsed.data;
}

describe("insertKbDump (writer, fake-capturing D1)", () => {
  it("9. INSERTs confidence_scores before their components (FK-satisfiable order)", async () => {
    const insert = await realWriter();
    const { db, captured } = fakeD1();
    await insert(db as never, validatedDump(buildDump()));

    const scoreIdx = captured.findIndex((c) =>
      c.sql.includes("INTO atlas_confidence_scores"),
    );
    const compIdx = captured.findIndex((c) =>
      c.sql.includes("INTO atlas_confidence_components"),
    );
    const citationIdx = captured.findIndex((c) =>
      c.sql.includes("INTO atlas_citations"),
    );
    expect(scoreIdx).toBeGreaterThanOrEqual(0);
    expect(compIdx).toBeGreaterThan(scoreIdx);
    // citations is FK tier 0 — must precede confidence rows
    expect(citationIdx).toBeLessThan(scoreIdx);
    // every statement is an idempotent upsert
    for (const c of captured) {
      expect(c.sql.startsWith("INSERT OR REPLACE INTO")).toBe(true);
    }
  });

  it("9b. mints deterministic component_id as `${score_id}:${component_name}`", async () => {
    const insert = await realWriter();
    const { db, captured } = fakeD1();
    await insert(db as never, validatedDump(buildDump()));
    const compRows = captured.filter((c) =>
      c.sql.includes("INTO atlas_confidence_components"),
    );
    expect(compRows).toHaveLength(6);
    expect(compRows[0].args[0]).toBe("score-1:reference_projects");
    // score_id bound as the FK column
    expect(compRows[0].args[1]).toBe("score-1");
  });

  it("10. writes an atlas_audit_log row when the dump includes one", async () => {
    const insert = await realWriter();
    const { db, captured } = fakeD1();
    const dump = validatedDump(
      buildDump({
        audit_log: [
          {
            log_id: "log-1",
            entity_type: "confidence_score",
            entity_id: "score-1",
            action: "create",
            actor: "atlas-009",
            created_at: "2026-05-30T00:00:00Z",
          },
        ],
      }),
    );
    const result = await insert(db as never, dump);
    const auditRows = captured.filter((c) =>
      c.sql.includes("INTO atlas_audit_log"),
    );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0].args[0]).toBe("log-1");
    expect(result.audit_log).toBe(1);
  });

  it("11. binds NULL (not undefined) for a certificate whose issued_date is omitted (EBATT-243)", async () => {
    const insert = await realWriter();
    const { db, captured } = fakeD1();
    const dump = validatedDump(
      buildDump({
        manufacturers: [
          {
            manufacturer_id: "mfr-1",
            name: "EnerSys",
            crm_stage: "lead",
            atlas_stage: "under_review",
            created_at: "2026-05-30T00:00:00Z",
            updated_at: "2026-05-30T00:00:00Z",
          },
        ],
        certificates: [
          {
            certificate_id: "cert-1",
            manufacturer_id: "mfr-1",
            cert_type: "iec_62619",
            issuer: "TUV Rheinland",
            // issued_date intentionally omitted — unknown cert date
            created_at: "2026-05-30T00:00:00Z",
          },
        ],
      }),
    );
    const result = await insert(db as never, dump);
    expect(result.certificates).toBe(1);
    const certRows = captured.filter((c) =>
      c.sql.includes("INTO atlas_certificates"),
    );
    expect(certRows).toHaveLength(1);
    // bind order: certificate_id, manufacturer_id, product_id, cert_type, issuer, issued_date, ...
    expect(certRows[0].args[5]).toBeNull(); // D1 .bind(undefined) would throw D1_TYPE_ERROR
  });

  it("2. idempotent — replaying the same dump issues identical statements + counts", async () => {
    const insert = await realWriter();
    const dump = validatedDump(buildDump());

    const first = fakeD1();
    const r1 = await insert(first.db as never, dump);
    const second = fakeD1();
    const r2 = await insert(second.db as never, dump);

    expect(r1).toEqual(r2);
    expect(r1.confidence_components).toBe(6);
    // INSERT OR REPLACE + deterministic component_id ⇒ byte-identical statement stream
    expect(first.captured).toEqual(second.captured);
  });

  // EBATT-315 Sprint 2 — atlas_products provenance binds. Append-at-end column
  // order (source_url, source_pdf_sha256) puts them at bind indices 10 and 11.
  const validProduct = {
    product_id: "prod-1",
    manufacturer_id: "mfr-1",
    chemistry: "lifepo4",
    application_type: "telecom_dc",
    model_number: "SBS-190F",
    created_at: "2026-07-16T00:00:00Z",
    updated_at: "2026-07-16T00:00:00Z",
  };

  it("6. binds provenance values into the atlas_products INSERT (present + NULL when absent)", async () => {
    const insert = await realWriter();

    // (a) product carrying both provenance values → bound at indices 10 and 11.
    const withProv = fakeD1();
    await insert(
      withProv.db as never,
      validatedDump(
        buildDump({
          products: [
            {
              ...validProduct,
              source_url: "https://example.com/datasheet.pdf",
              source_pdf_sha256: "a".repeat(64),
            },
          ],
        }),
      ),
    );
    const provRows = withProv.captured.filter((c) =>
      c.sql.includes("INTO atlas_products"),
    );
    expect(provRows).toHaveLength(1);
    expect(provRows[0].args[10]).toBe("https://example.com/datasheet.pdf");
    expect(provRows[0].args[11]).toBe("a".repeat(64));

    // (b) legacy product with no provenance → both positions bind null (not undefined;
    // D1 .bind(undefined) throws D1_TYPE_ERROR — mirrors existing test #11).
    const legacy = fakeD1();
    await insert(
      legacy.db as never,
      validatedDump(buildDump({ products: [validProduct] })),
    );
    const legacyRows = legacy.captured.filter((c) =>
      c.sql.includes("INTO atlas_products"),
    );
    expect(legacyRows).toHaveLength(1);
    expect(legacyRows[0].args[10]).toBeNull();
    expect(legacyRows[0].args[11]).toBeNull();
  });

  // --- EBATT-492: the guarded atlas_product_discharge_rates branch ---
  //
  // The machine identity is asserted as the LITERAL "atlas-extraction" rather than
  // via ATLAS_EXTRACTION_ENTERED_BY: the constant and the guard must not drift, and a
  // test that imports the constant cannot notice if it does.

  const rate = (duration_minutes: number, amps: number, end_voltage_vpc = 1.75) => ({
    end_voltage_vpc,
    duration_minutes,
    amps,
  });

  const storedRow = (
    atlas_product_id: string,
    duration_minutes: number,
    amps: number,
    entered_by = "atlas-extraction",
  ): DischargeRow => ({
    atlas_product_id,
    end_voltage_vpc: 1.75,
    duration_minutes,
    amps,
    entered_by,
    entered_at: "2026-01-01T00:00:00Z",
  });

  const rateInserts = (captured: Captured[]) =>
    captured.filter((c) => c.sql.startsWith("INSERT INTO atlas_product_discharge_rates"));
  const rateDeletes = (captured: Captured[]) =>
    captured.filter((c) => c.sql.startsWith("DELETE FROM atlas_product_discharge_rates"));

  it("EBATT-492 #2. clean product → rows written stamped atlas-extraction, count = rows written", async () => {
    const insert = await realWriter();
    const { db, captured, discharge } = fakeD1();
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_discharge_rates: [
            { atlas_product_id: "492-clean", rates: [rate(60, 100), rate(120, 60)] },
          ],
        }),
      ),
    );

    expect(result.product_discharge_rates).toBe(2);
    expect(result.product_discharge_rates_skipped).toEqual([]);
    expect(discharge).toHaveLength(2);
    expect(discharge.every((r) => r.entered_by === "atlas-extraction")).toBe(true);

    // Spec §5 deviation (a): a scoped DELETE + plain INSERTs, never INSERT OR REPLACE.
    expect(rateInserts(captured)).toHaveLength(2);
    const deletes = rateDeletes(captured);
    expect(deletes).toHaveLength(1);
    expect(deletes[0].args).toEqual(["492-clean", "atlas-extraction"]);
  });

  it("EBATT-492 #3. machine-only product → scoped DELETE replaces, it does not accumulate (3 stored, 2 sent → 2 remain)", async () => {
    const insert = await realWriter();
    const { db, discharge } = fakeD1([
      storedRow("492-machine", 30, 200),
      storedRow("492-machine", 60, 100),
      storedRow("492-machine", 120, 60),
    ]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_discharge_rates: [
            { atlas_product_id: "492-machine", rates: [rate(60, 111), rate(240, 30)] },
          ],
        }),
      ),
    );

    expect(result.product_discharge_rates).toBe(2);
    expect(discharge).toHaveLength(2);
    expect(discharge.map((r) => r.duration_minutes).sort((a, b) => a - b)).toEqual([60, 240]);
    expect(discharge.find((r) => r.duration_minutes === 60)?.amps).toBe(111);
  });

  it("EBATT-492 #4. reviewer-held product → nothing written, id skipped, reviewer row byte-identical", async () => {
    const insert = await realWriter();
    const reviewerRow: DischargeRow = {
      atlas_product_id: "492-held",
      end_voltage_vpc: 1.75,
      duration_minutes: 60,
      amps: 999,
      entered_by: "user-123",
      entered_at: "2026-01-01T00:00:00Z",
    };
    const { db, captured, discharge } = fakeD1([reviewerRow]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_discharge_rates: [
            { atlas_product_id: "492-held", rates: [rate(60, 1), rate(120, 2)] },
          ],
        }),
      ),
    );

    expect(result.product_discharge_rates).toBe(0);
    expect(result.product_discharge_rates_skipped).toEqual(["492-held"]);
    // All six columns unchanged — the row the reviewer entered, not a rewrite of it.
    expect(discharge).toEqual([reviewerRow]);
    // Not even the scoped DELETE is issued for a guarded product.
    expect(rateInserts(captured)).toHaveLength(0);
    expect(rateDeletes(captured)).toHaveLength(0);
  });

  it("EBATT-492 #5. mixed dump → the clean product writes, the guarded one is skipped", async () => {
    const insert = await realWriter();
    const { db, discharge } = fakeD1([storedRow("492-held", 60, 999, "user-123")]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_discharge_rates: [
            { atlas_product_id: "492-held", rates: [rate(60, 1), rate(120, 2)] },
            { atlas_product_id: "492-clean", rates: [rate(60, 100)] },
          ],
        }),
      ),
    );

    expect(result.product_discharge_rates).toBe(1);
    expect(result.product_discharge_rates_skipped).toEqual(["492-held"]);
    expect(discharge.filter((r) => r.atlas_product_id === "492-clean")).toHaveLength(1);
    expect(discharge.filter((r) => r.atlas_product_id === "492-held")).toEqual([
      storedRow("492-held", 60, 999, "user-123"),
    ]);
  });

  it("EBATT-492 #6. the count is rows WRITTEN, not any payload length (#949)", async () => {
    const insert = await realWriter();
    const { db } = fakeD1([storedRow("492-held", 60, 999, "user-123")]);
    const dump = validatedDump(
      buildDump({
        product_discharge_rates: [
          {
            atlas_product_id: "492-held",
            rates: [rate(30, 4), rate(60, 3), rate(120, 2), rate(240, 1)],
          },
          { atlas_product_id: "492-clean", rates: [rate(30, 9), rate(60, 8), rate(120, 7)] },
        ],
      }),
    );
    const result = await insert(db as never, dump);

    const payloadEntries = dump.product_discharge_rates.length; // 2
    const payloadRates = dump.product_discharge_rates.reduce((s, e) => s + e.rates.length, 0); // 7
    expect(result.product_discharge_rates).toBe(3);
    expect(result.product_discharge_rates).not.toBe(payloadEntries);
    expect(result.product_discharge_rates).not.toBe(payloadRates);
  });

  it("EBATT-492 #7. absent key → writes nothing, returns 0 and [], does not throw", async () => {
    const insert = await realWriter();
    const { db, captured, discharge } = fakeD1();
    const result = await insert(db as never, validatedDump(buildDump()));

    expect(result.product_discharge_rates).toBe(0);
    expect(result.product_discharge_rates_skipped).toEqual([]);
    expect(discharge).toHaveLength(0);
    expect(
      captured.filter((c) => c.sql.includes("atlas_product_discharge_rates")),
    ).toHaveLength(0);
  });

  it("EBATT-492 #8. entered_at is identical across every row of one product (hoisted per product)", async () => {
    const insert = await realWriter();
    const { db, discharge } = fakeD1();
    await insert(
      db as never,
      validatedDump(
        buildDump({
          product_discharge_rates: [
            {
              atlas_product_id: "492-clean",
              rates: [rate(30, 200), rate(60, 100), rate(120, 60), rate(240, 30)],
            },
          ],
        }),
      ),
    );

    expect(discharge).toHaveLength(4);
    expect(new Set(discharge.map((r) => r.entered_at)).size).toBe(1);
  });

  it("EBATT-492 #10. INVARIANT: the returned count equals the machine rows the dump leaves in the table", async () => {
    // Review B-1. The count is only trustworthy evidence of database state if it is the
    // row total, never a payload total — so assert it against the store, not a literal.
    const insert = await realWriter();
    const { db, discharge } = fakeD1([
      storedRow("492-held", 60, 999, "user-123"), // reviewer-held → guarded, not ours
      storedRow("492-a", 30, 1), // stale machine row → replaced by the scoped DELETE
    ]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_discharge_rates: [
            { atlas_product_id: "492-held", rates: [rate(60, 1), rate(120, 2)] },
            { atlas_product_id: "492-a", rates: [rate(60, 100), rate(120, 60)] },
            { atlas_product_id: "492-b", rates: [rate(60, 5)] },
          ],
        }),
      ),
    );

    const machineRows = discharge.filter((r) => r.entered_by === "atlas-extraction");
    expect(result.product_discharge_rates).toBe(machineRows.length);
    expect(result.product_discharge_rates).toBe(3);
    expect(result.product_discharge_rates_skipped).toEqual(["492-held"]);
    // The stale 492-a row was replaced, not accumulated, and the reviewer row survives.
    expect(discharge).toHaveLength(4);
    expect(discharge.filter((r) => r.atlas_product_id === "492-a")).toHaveLength(2);
  });

  it("EBATT-492 #11. a dump repeating one atlas_product_id never reaches the writer (400 at the wire)", async () => {
    // The scoped DELETE makes the second entry destructive, so the contract forbids the
    // shape rather than letting the writer silently pick a winner. Pinned here, at the
    // writer's own boundary, because this is the writer invariant the schema protects.
    const parsed = kbIngestDumpSchema.safeParse(
      buildDump({
        product_discharge_rates: [
          { atlas_product_id: "492-twice", rates: [rate(60, 100)] },
          { atlas_product_id: "492-twice", rates: [rate(120, 60)] },
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });

  // --- EBATT-493: the guarded atlas_product_curation branch ---
  //
  // As above, the machine identity is asserted as the LITERAL "atlas-extraction"
  // rather than via ATLAS_EXTRACTION_ENTERED_BY: a test that imports the constant
  // cannot notice if the constant and the guard drift apart.
  //
  // The reviewer-owned columns are chemistry_mapped, chemistry_confirmed, notes,
  // corrected_nominal_voltage and corrected_capacity_ah. #2 and #9 below assert the
  // SQL TEXT itself, not just the resulting store: the entire safety property of this
  // spec is a SET list that omits those five, and a store-only assertion would still
  // pass if a later edit added them while the fake ignored them.
  const REVIEWER_OWNED_COLUMNS = [
    "chemistry_mapped",
    "chemistry_confirmed",
    "notes",
    "corrected_nominal_voltage",
    "corrected_capacity_ah",
  ] as const;

  const curationWrites = (captured: Captured[]) =>
    captured.filter((c) => c.sql.startsWith("INSERT INTO atlas_product_curation"));
  const curationSql = (captured: Captured[]) =>
    captured.filter((c) => c.sql.includes("atlas_product_curation"));

  it("EBATT-493 #1. reviewer-owned row → zero statements touch atlas_product_curation beyond the guard, id skipped, count 0", async () => {
    const insert = await realWriter();
    const held = curationRow("493-held", {
      length_mm: 254,
      chemistry_confirmed: 1,
      notes: "measured on the bench",
      corrected_capacity_ah: 77.5,
      updated_by: "vanya",
      updated_at: "2026-02-02T00:00:00Z",
    });
    const { db, captured, curation } = fakeD1([], [held]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_curation_prefill: [
            { atlas_product_id: "493-held", cell_count: 6, length_mm: 999 },
          ],
        }),
      ),
    );

    expect(result.product_curation_prefill).toBe(0);
    expect(result.product_curation_prefill_skipped).toEqual(["493-held"]);
    // All 15 columns unchanged — the row the reviewer wrote, not a rewrite of it.
    expect(curation).toEqual([held]);
    expect(curationWrites(captured)).toHaveLength(0);
  });

  it("EBATT-493 #2. SAFETY: no reviewer-owned column appears in the INSERT list or the DO UPDATE SET list", async () => {
    const insert = await realWriter();
    const { db, captured } = fakeD1();
    await insert(
      db as never,
      validatedDump(
        buildDump({
          product_curation_prefill: [
            { atlas_product_id: "493-clean", cell_count: 6 },
          ],
        }),
      ),
    );

    const writes = curationWrites(captured);
    expect(writes).toHaveLength(1);
    const sql = writes[0].sql;
    for (const column of REVIEWER_OWNED_COLUMNS) {
      // Asserted against the SQL TEXT because this omission IS the safety property:
      // a later "completeness" edit restoring any one of them silently reinstates the
      // F-1 regression, and prose in a comment would not have caught it.
      expect(sql).not.toContain(column);
    }
    // And it is emphatically not upsertCuration's whole-row statement.
    expect(sql).not.toContain("chemistry_mapped = excluded.chemistry_mapped");
  });

  it("EBATT-493 #3. an omitted field binds NULL and COALESCE preserves the stored value", async () => {
    const insert = await realWriter();
    const stored = curationRow("493-machine", {
      cell_count: 4,
      width_mm: 174,
      product_range: "Xtreme VR",
    });
    const { db, captured, curation } = fakeD1([], [stored]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          // width_mm and product_range omitted — a re-extraction that lost them.
          product_curation_prefill: [
            { atlas_product_id: "493-machine", cell_count: 6 },
          ],
        }),
      ),
    );

    expect(result.product_curation_prefill).toBe(1);
    const write = curationWrites(captured)[0];
    // Whitespace-insensitive: the SET list is column-aligned for readability, so an
    // exact-spacing assertion would break on a reformat without a behaviour change.
    expect(write.sql).toMatch(
      /COALESCE\(excluded\.width_mm,\s+atlas_product_curation\.width_mm\)/,
    );
    // bind order: id, cell_count, length_mm, width_mm, height_mm, weight_kg, …
    expect(write.args[3]).toBeNull();
    expect(write.args[3]).not.toBeUndefined();
    // The omission did not clear the known value.
    expect(curation[0].width_mm).toBe(174);
    expect(curation[0].product_range).toBe("Xtreme VR");
    expect(curation[0].cell_count).toBe(6);
  });

  it("EBATT-493 #4. insert path stamps updated_by='atlas-extraction' and leaves chemistry_confirmed at its DEFAULT 0", async () => {
    const insert = await realWriter();
    const { db, captured, curation } = fakeD1();
    await insert(
      db as never,
      validatedDump(
        buildDump({
          product_curation_prefill: [
            {
              atlas_product_id: "493-clean",
              cell_count: 6,
              design_life_years: 20,
              product_range: "Xtreme VR",
            },
          ],
        }),
      ),
    );

    const write = curationWrites(captured)[0];
    // Bound updated_by is the 9th of 10 columns.
    expect(write.args[8]).toBe("atlas-extraction");
    // chemistry_confirmed is absent from the INSERT column list, so the table default
    // applies — machine data is unconfirmed by definition.
    expect(write.sql).not.toContain("chemistry_confirmed");
    expect(curation).toHaveLength(1);
    expect(curation[0].chemistry_confirmed).toBe(0);
    expect(curation[0].updated_by).toBe("atlas-extraction");
  });

  it("EBATT-493 #5. dimensions round half-up ONCE at the bind; weight_kg (REAL) is never rounded", async () => {
    const insert = await realWriter();
    const { db, captured, curation } = fakeD1();
    await insert(
      db as never,
      validatedDump(
        buildDump({
          product_curation_prefill: [
            {
              atlas_product_id: "493-round",
              length_mm: 173.99,
              width_mm: 232.91,
              height_mm: 100.5,
              weight_kg: 31.7,
            },
          ],
        }),
      ),
    );

    const args = curationWrites(captured)[0].args;
    expect(args[2]).toBe(174); // length_mm  173.99 → 174
    expect(args[3]).toBe(233); // width_mm   232.91 → 233
    expect(args[4]).toBe(101); // height_mm  100.5  → 101 (half-UP)
    expect(args[5]).toBe(31.7); // weight_kg REAL, unrounded
    expect(curation[0].height_mm).toBe(101);
    expect(curation[0].weight_kg).toBe(31.7);
  });

  it("EBATT-493 #6. a machine-owned row whose chemistry_confirmed=1 keeps it through a machine re-run", async () => {
    // A reviewer confirmed the chemistry on a row the machine owns. The ownership
    // guard does not fire (updated_by is still the machine), so this is the case the
    // SET-list omission alone has to carry.
    const insert = await realWriter();
    const stored = curationRow("493-confirmed", {
      chemistry_confirmed: 1,
      chemistry_mapped: "VRLA",
      corrected_nominal_voltage: 12.2,
      cell_count: 4,
    });
    const { db, curation } = fakeD1([], [stored]);
    const result = await insert(
      db as never,
      validatedDump(
        buildDump({
          product_curation_prefill: [
            { atlas_product_id: "493-confirmed", cell_count: 6 },
          ],
        }),
      ),
    );

    expect(result.product_curation_prefill).toBe(1);
    expect(curation[0].cell_count).toBe(6);
    expect(curation[0].chemistry_confirmed).toBe(1);
    expect(curation[0].chemistry_mapped).toBe("VRLA");
    expect(curation[0].corrected_nominal_voltage).toBe(12.2);
  });

  it("EBATT-493 #7. the count is rows WRITTEN, not the payload length (#949)", async () => {
    const insert = await realWriter();
    const { db, curation } = fakeD1(
      [],
      [curationRow("493-held", { updated_by: "vanya" })],
    );
    const dump = validatedDump(
      buildDump({
        product_curation_prefill: [
          { atlas_product_id: "493-held", cell_count: 6 },
          { atlas_product_id: "493-a", cell_count: 4 },
          { atlas_product_id: "493-b", cell_count: 2 },
        ],
      }),
    );
    const result = await insert(db as never, dump);

    const payloadEntries = dump.product_curation_prefill.length; // 3
    expect(result.product_curation_prefill).toBe(2);
    expect(result.product_curation_prefill).not.toBe(payloadEntries);
    expect(result.product_curation_prefill_skipped).toEqual(["493-held"]);
    // INVARIANT: the count equals the machine-owned rows the dump leaves behind.
    expect(
      curation.filter((r) => r.updated_by === "atlas-extraction"),
    ).toHaveLength(result.product_curation_prefill);
  });

  it("EBATT-493 #8. absent key → count 0, skipped [], and no curation SQL emitted at all", async () => {
    const insert = await realWriter();
    const { db, captured, curation } = fakeD1();
    const result = await insert(db as never, validatedDump(buildDump()));

    expect(result.product_curation_prefill).toBe(0);
    expect(result.product_curation_prefill_skipped).toEqual([]);
    expect(curation).toHaveLength(0);
    expect(curationSql(captured)).toHaveLength(0);
  });

  it("EBATT-493 #9. the guard is a bounded existential read against updated_by, not a whole-row SELECT", async () => {
    const insert = await realWriter();
    const { db, captured } = fakeD1();
    await insert(
      db as never,
      validatedDump(
        buildDump({
          product_curation_prefill: [
            { atlas_product_id: "493-clean", cell_count: 6 },
          ],
        }),
      ),
    );

    const guard = curationSql(captured).find((c) =>
      c.sql.includes("FROM atlas_product_curation"),
    );
    expect(guard).toBeDefined();
    expect(guard?.sql).toContain("updated_by <> ?");
    expect(guard?.sql).toContain("LIMIT 1");
    expect(guard?.args).toEqual(["493-clean", "atlas-extraction"]);
  });

  it("EBATT-493 #10. a dump repeating one atlas_product_id never reaches the writer (400 at the wire)", async () => {
    const parsed = kbIngestDumpSchema.safeParse(
      buildDump({
        product_curation_prefill: [
          { atlas_product_id: "493-twice", cell_count: 6 },
          { atlas_product_id: "493-twice", cell_count: 4 },
        ],
      }),
    );
    expect(parsed.success).toBe(false);
  });
});
