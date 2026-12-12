/**
 * EBATT-408 Sprint 6 — the cross-path guard suite.
 *
 * eBatt has two ways discharge rates enter the catalogue: the CSV import path
 * (validateImportData -> ENFORCING_DISCHARGE_RULE_IDS) and the curated Atlas path
 * (PUT .../discharge-rates). Sprints 4-5 made the first enforcing; Sprint 6 made
 * the second. This file is the test that fails when they drift apart again: the
 * same (chemistry, end voltage) pair and the same series shape must get the same
 * verdict whichever door the data comes through.
 *
 * It also owns the route's 200-path cases (moved here so the route's own test
 * file stays under the 300-line gate) and the only coverage dischargeGridHelpers
 * has.
 *
 * NOT covered, deliberately: the Atlas promotion path. promotion-writer.ts:121-148
 * inserts from staging rows this PUT gate has already validated, so it needs no
 * guard of its own (plan §2.7). No test is written to "verify" that absence.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { checkEodvForChemistry } from "@/lib/validation/rules/discharge-rules";
import { validateImportData } from "@/lib/validation/import-validator";
import { validateRows } from "@/app/admin-atlas-7/dischargeGridHelpers";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetAtlasProduct = vi.fn();
const mockGetProductDischargeRates = vi.fn();
const mockReplaceProductDischargeRates = vi.fn();
const mockGetCuration = vi.fn();
vi.mock("@/lib/atlas/curation-queries", () => ({
  getAtlasProduct: (...args: unknown[]) => mockGetAtlasProduct(...args),
  getProductDischargeRates: (...args: unknown[]) =>
    mockGetProductDischargeRates(...args),
  replaceProductDischargeRates: (...args: unknown[]) =>
    mockReplaceProductDischargeRates(...args),
  getCuration: (...args: unknown[]) => mockGetCuration(...args),
}));

const PRODUCT_ID = "prod-abc123";

/** The neutral ActorContext shape built in src/__tests__/authorization.test.ts:20-28. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: {} } };
  mockAuth.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "admin-7",
      email: "admin@example.com",
      tenantId: "ebatt",
      role: "super_admin",
      rateLimitTier: "free",
      actor: OPERATOR_ACTOR,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  });
  mockGetAtlasProduct.mockResolvedValue({
    chemistry: "vrla",
    model_number: "OPzS-200",
    voltage_nominal: null,
    capacity_ah: null,
  });
  mockGetCuration.mockResolvedValue(null);
  mockReplaceProductDischargeRates.mockResolvedValue(undefined);
  mockGetProductDischargeRates.mockResolvedValue([]);
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

interface Rate {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/** PUT the given rates through the real route handler. */
async function putRates(rates: Rate[]): Promise<Response> {
  const mod = await import(
    "@/app/api/v1/admin/atlas/products/[productId]/discharge-rates/route"
  );
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/admin/atlas/products/${PRODUCT_ID}/discharge-rates`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rates }),
    },
  );
  return mod.PUT(req, { params: Promise.resolve({ productId: PRODUCT_ID }) });
}

/** Run the CSV discharge rules and return only the issues for one rule id. */
async function csvIssues(
  rows: Record<string, unknown>[],
  ruleId: string,
): Promise<string[]> {
  const result = await validateImportData(rows, "discharge_rates");
  return result.issues.filter((i) => i.ruleId === ruleId).map((i) => i.message);
}

/**
 * (catalogue chemistry, end voltage) -> admissible? One expected column, three
 * consumers: the shared predicate, the CSV rule DR-EVP-001, and the curated PUT.
 *
 * 2.00 V/cell on VRLA/VLA is deliberately absent: DR-EVP-001 admits it (inside
 * [1.60, 2.00]) but the CSV path's DR-EVP-002 rejects it for being >= the 2.0 V
 * nominal, while the curated route enforces only DR-EVP-001. That asymmetry is
 * real and out of Sprint 6's scope — asserting parity there would be false.
 */
const EODV_PARITY: Array<[string, number, boolean]> = [
  ["VRLA", 1.75, true],
  ["VRLA", 0, false],
  ["VRLA", 2.5, false],
  ["VLA", 1.65, true],
  ["VLA", 0, false],
  ["NiCd", 1.0, true],
  ["NiCd", 1.75, false],
  ["LiFePO4", 0, true],
  ["LiFePO4", 1.75, false],
];

describe("EBATT-408 — EODV verdict parity across ingest paths", () => {
  it.each(EODV_PARITY)(
    "%s @ %sV/cell: all three paths agree (admissible=%s)",
    async (chemistry, evpc, admissible) => {
      // 1. the shared predicate
      expect(checkEodvForChemistry(chemistry, evpc) === null).toBe(admissible);

      // 2. the CSV import path (DR-EVP-001)
      const issues = await csvIssues(
        [
          {
            model_name: "M-1",
            chemistry,
            end_voltage_vpc: evpc,
            duration_minutes: 60,
            amps: 10,
          },
        ],
        "DR-EVP-001",
      );
      expect(issues.length === 0).toBe(admissible);

      // 3. the curated Atlas path, with the reviewer's chemistry_mapped override
      mockGetCuration.mockResolvedValue({ chemistry_mapped: chemistry });
      const res = await putRates([
        { end_voltage_vpc: evpc, duration_minutes: 60, amps: 10 },
      ]);
      expect(res.status).toBe(admissible ? 200 : 400);
      if (!admissible) {
        expect((await res.json()).error.message).toContain(chemistry);
      }
    },
  );
});

/** Constant delivered Ah (100) at four durations — the C/t fill-in signature. */
const SYNTHETIC: Rate[] = [
  { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 200 },
  { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
  { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 50 },
  { end_voltage_vpc: 1.75, duration_minutes: 240, amps: 25 },
];

/** Delivered Ah rises 50 -> 80 with duration — a measured curve. */
const MEASURED: Rate[] = [
  { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 100 },
  { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 60 },
  { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 35 },
  { end_voltage_vpc: 1.75, duration_minutes: 240, amps: 20 },
];

/**
 * EBATT-491 — 240 min draws MORE amps (40) than 120 min (35). Impossible on the
 * duration axis, so DR-MON-001 fires. Delivered Ah rises 50 -> 160, nowhere near
 * constant, so DR-SYN-001 stays silent and the two signals remain separable.
 */
const NON_MONOTONIC_DURATION: Rate[] = [
  { end_voltage_vpc: 1.75, duration_minutes: 30, amps: 100 },
  { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 60 },
  { end_voltage_vpc: 1.75, duration_minutes: 120, amps: 35 },
  { end_voltage_vpc: 1.75, duration_minutes: 240, amps: 40 },
];

/**
 * EBATT-491 — the EverExceed OPzS shape: a 1.67 V/cell column copied verbatim
 * from the 1.75 column. Four shared durations, comfortably over
 * MIN_SHARED_DURATIONS_FOR_DUPLICATE (3), so DR-MON-002 sub-check B fires. Each
 * column is individually descending, so DR-MON-001 does not.
 *
 * The route's dup-tuple 400 runs BEFORE this guard but cannot shadow it: its key
 * is (end_voltage_vpc, duration_minutes) and amps is excluded (route.ts:17-18),
 * so a duplicated COLUMN at a distinct end voltage yields only unique tuples.
 */
const DUPLICATED_COLUMN: Rate[] = [
  ...MEASURED,
  ...MEASURED.map((r) => ({ ...r, end_voltage_vpc: 1.67 })),
];

/**
 * EBATT-491 — both derived AND duplicated. Used only to pin gate ORDER.
 *
 * It must be built on the END-VOLTAGE axis: a series cannot be both C/t-synthetic
 * and violate DR-MON-001 on the duration axis, because rising amps at rising
 * duration makes delivered Ah climb steeply — the opposite of the constant-Ah
 * signature DR-SYN-001 keys on.
 */
const SYNTHETIC_AND_DUPLICATED: Rate[] = [
  ...SYNTHETIC,
  ...SYNTHETIC.map((r) => ({ ...r, end_voltage_vpc: 1.67 })),
];

function asCsvRows(rates: Rate[]): Record<string, unknown>[] {
  return rates.map((r) => ({ model_name: "M-1", chemistry: "VRLA", ...r }));
}

describe("EBATT-408 — DR-SYN-001 verdict parity across ingest paths", () => {
  it("returns 403 for a super_admin outside the operator organisation before any write", async () => {
    const base = {
      success: true,
      context: {
        authMethod: "session",
        userId: "admin-7",
        email: "admin@example.com",
        tenantId: "ebatt",
        role: "super_admin",
        rateLimitTier: "free",
        actor: OPERATOR_ACTOR,
      },
      tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
    };
    mockAuth.mockResolvedValue({
      ...base,
      context: { ...base.context, actor: { ...OPERATOR_ACTOR, isOperatorStaff: false } },
    });
    const res = await putRates(MEASURED);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("rejects a synthetic C/t series on BOTH paths", async () => {
    expect(await csvIssues(asCsvRows(SYNTHETIC), "DR-SYN-001")).toHaveLength(1);

    const res = await putRates(SYNTHETIC);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("DR-SYN-001");
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("accepts a measured series on BOTH paths", async () => {
    expect(await csvIssues(asCsvRows(MEASURED), "DR-SYN-001")).toHaveLength(0);

    const res = await putRates(MEASURED);
    expect(res.status).toBe(200);
    expect(mockReplaceProductDischargeRates).toHaveBeenCalled();
  });

  it("lets a 2-point series through on BOTH paths (verdict 'unknown')", async () => {
    // Pinned deliberately: fewer than 3 distinct durations is not evidence of
    // fabrication (discharge-rules.ts:388-391). Tightening this must argue here.
    const twoPoint = MEASURED.slice(0, 2);
    expect(await csvIssues(asCsvRows(twoPoint), "DR-SYN-001")).toHaveLength(0);
    expect((await putRates(twoPoint)).status).toBe(200);
  });
});

describe("EBATT-491 — monotonicity verdict parity across ingest paths", () => {
  it("rejects a duration-axis violation on BOTH paths (DR-MON-001)", async () => {
    expect(
      await csvIssues(asCsvRows(NON_MONOTONIC_DURATION), "DR-MON-001"),
    ).not.toHaveLength(0);
    // The 400 below is provably the monotonicity guard and not the synthesis
    // guard firing first — that one runs earlier and would mask this case.
    expect(
      await csvIssues(asCsvRows(NON_MONOTONIC_DURATION), "DR-SYN-001"),
    ).toHaveLength(0);

    const res = await putRates(NON_MONOTONIC_DURATION);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("DR-MON-001");
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("rejects a duplicated end-voltage column on BOTH paths (DR-MON-002)", async () => {
    expect(
      await csvIssues(asCsvRows(DUPLICATED_COLUMN), "DR-MON-002"),
    ).not.toHaveLength(0);
    expect(
      await csvIssues(asCsvRows(DUPLICATED_COLUMN), "DR-SYN-001"),
    ).toHaveLength(0);

    const res = await putRates(DUPLICATED_COLUMN);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("DR-MON-002");
    expect(mockReplaceProductDischargeRates).not.toHaveBeenCalled();
  });

  it("accepts a clean measured series on BOTH paths", async () => {
    // The falsifier. A guard that rejected everything would pass the two cases
    // above and fail here.
    expect(await csvIssues(asCsvRows(MEASURED), "DR-MON-001")).toHaveLength(0);
    expect(await csvIssues(asCsvRows(MEASURED), "DR-MON-002")).toHaveLength(0);

    const res = await putRates(MEASURED);
    expect(res.status).toBe(200);
    expect(mockReplaceProductDischargeRates).toHaveBeenCalled();
  });

  it("keeps the synthesis guard ahead of the monotonicity guard", async () => {
    // Pins the cost order in curated-rate-guards.ts checkCuratedRates and the
    // order route.ts:8 documents. Both defects are present; DR-SYN-001 wins.
    const res = await putRates(SYNTHETIC_AND_DUPLICATED);
    expect(res.status).toBe(400);
    const message = (await res.json()).error.message;
    expect(message).toContain("DR-SYN-001");
    expect(message).not.toContain("DR-MON-002");
  });

  it("still lets a 2-point series through on BOTH paths", async () => {
    // Pinned beside the DR-SYN-001 2-point case above: DR-MON-001 needs 2+
    // entries per group and sees a descending run here, and sub-check B needs 3
    // shared durations across 2 columns. The new leaf must not quietly tighten
    // an admissibility boundary EBATT-408 argued for.
    const twoPoint = MEASURED.slice(0, 2);
    expect(await csvIssues(asCsvRows(twoPoint), "DR-MON-001")).toHaveLength(0);
    expect(await csvIssues(asCsvRows(twoPoint), "DR-MON-002")).toHaveLength(0);
    expect((await putRates(twoPoint)).status).toBe(200);
  });
});

describe("EBATT-408 — curated route chemistry resolution", () => {
  it("admits the lithium sentinel when curation maps the product to LiFePO4", async () => {
    mockGetCuration.mockResolvedValue({ chemistry_mapped: "LiFePO4" });
    const rates = [{ end_voltage_vpc: 0, duration_minutes: 60, amps: 10 }];

    const res = await putRates(rates);
    expect(res.status).toBe(200);
    expect(mockReplaceProductDischargeRates).toHaveBeenCalledWith(
      {},
      PRODUCT_ID,
      rates,
      "admin-7",
    );
  });

  it("honours the reviewer's chemistry_mapped over the Atlas default map", async () => {
    // lead_acid defaults to VLA, which rejects the sentinel; the override wins.
    // This is the case that fails if getCuration is dropped for the map alone.
    mockGetAtlasProduct.mockResolvedValue({
      chemistry: "lead_acid",
      model_number: "OPzS-200",
      voltage_nominal: null,
      capacity_ah: null,
    });
    mockGetCuration.mockResolvedValue({ chemistry_mapped: "LiFePO4" });

    const res = await putRates([
      { end_voltage_vpc: 0, duration_minutes: 60, amps: 10 },
    ]);
    expect(res.status).toBe(200);
  });

  it("skips the EODV check when the Atlas chemistry has no catalogue mapping", async () => {
    // Not in CHEMISTRY_DEFAULT_MAP and un-curated -> mapped is null. Must fall
    // through to a 200, not 500: promotion readiness already blocks this product.
    mockGetAtlasProduct.mockResolvedValue({
      chemistry: "nickel_metal_hydride",
      model_number: "NiMH-1",
      voltage_nominal: null,
      capacity_ah: null,
    });

    const res = await putRates([
      { end_voltage_vpc: 0, duration_minutes: 60, amps: 10 },
    ]);
    expect(res.status).toBe(200);
    expect(mockReplaceProductDischargeRates).toHaveBeenCalled();
  });
});

describe("EBATT-408 — admin grid admits the sentinel a reviewer must type", () => {
  it("parses end_voltage_vpc '0' without error", () => {
    const { errors, parsed } = validateRows([
      { end_voltage_vpc: "0", duration_minutes: "60", amps: "42" },
    ]);
    expect(errors).toEqual({});
    expect(parsed).toEqual([
      { end_voltage_vpc: 0, duration_minutes: 60, amps: 42 },
    ]);
  });

  it("still rejects '0' for duration_minutes and amps (no allowZero)", () => {
    const { errors, parsed } = validateRows([
      { end_voltage_vpc: "1.75", duration_minutes: "0", amps: "0" },
    ]);
    expect(errors[0]?.duration_minutes).toBe("Must be a positive number");
    expect(errors[0]?.amps).toBe("Must be a positive number");
    expect(parsed).toEqual([]);
  });

  it("still rejects a negative end_voltage_vpc", () => {
    const { errors } = validateRows([
      { end_voltage_vpc: "-1", duration_minutes: "60", amps: "42" },
    ]);
    expect(errors[0]?.end_voltage_vpc).toBe("Must be a positive number");
  });
});
