/**
 * EBATT-896 Sprint 2 (BS_S3) — the four listing surfaces honour `siteVendorOnly`.
 * Cases 11–17 (SPEC §5): the vendor-lead route, the cost-analysis local-supplier list and the
 * quick-design vendor list admit or list only the site owner's manufacturers on a setting-on site,
 * and are unchanged when the setting is off. The scope module is the real one; only D1 and the
 * routes' collaborators are mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";

// ── Module mocks (hoisted; the routes are imported after them) ─────────

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
  NextRequest: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/build-version", () => ({ BUILD_VERSION: "test-version" }));

const tenantState = vi.hoisted(() => ({
  tenant: { id: "ebatt" } as { id: string; siteSettings?: unknown },
}));
vi.mock("@/lib/api/tenant", () => ({ resolveTenant: async () => tenantState.tenant }));

const envState = vi.hoisted(() => ({ env: null as unknown }));
vi.mock("@/lib/cloudflare-env", () => ({
  getCloudflareEnv: () => envState.env,
  isLocalDev: () => false,
  DEV_MODE_MESSAGE: "dev mode",
}));

const authState = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequestAllowAnon: async () => authState.result,
  authenticateRequest: async () => ({ success: false, status: 401, error: "unauthenticated" }),
  requestTenant: (auth: { tenant: unknown }) => auth.tenant,
}));

vi.mock("@/lib/vendor-listings/leads-write-queries", () => ({ insertVendorLead: vi.fn() }));
vi.mock("@/lib/rate-limit/rolling-window", () => ({
  checkRollingWindow: () => ({ allowed: true, retryAfterSec: 0 }),
  recordHit: vi.fn(),
}));
vi.mock("@/lib/hybrid-calculator/queries", () => ({ getOwnedSimulationRow: vi.fn() }));
vi.mock("@/lib/hybrid-calculator/storage", () => ({ retrieveSimulationOutput: vi.fn() }));
vi.mock("@/lib/hybrid-calculator/auto-sizer/bom-matcher", () => ({ matchBatteryProducts: vi.fn() }));
vi.mock("@/lib/batteries/visibility", () => ({ batteryVisibility: () => ({}) }));
vi.mock("@/lib/quotes/matching", () => ({ matchManufacturersForQuote: vi.fn() }));

import { insertVendorLead } from "@/lib/vendor-listings/leads-write-queries";
import { recordHit } from "@/lib/rate-limit/rolling-window";
import { getOwnedSimulationRow } from "@/lib/hybrid-calculator/queries";
import { retrieveSimulationOutput } from "@/lib/hybrid-calculator/storage";
import { matchBatteryProducts } from "@/lib/hybrid-calculator/auto-sizer/bom-matcher";
import { matchManufacturersForQuote } from "@/lib/quotes/matching";
import { POST as vendorLeadPost } from "@/app/api/v1/vendor-leads/route";
import { GET as costGet, POST as costPost } from "@/app/api/v1/hybrid/cost-analysis/route";
import { POST as matchPost } from "@/app/api/v1/calculate/hybrid/match-products/route";

const mockInsert = vi.mocked(insertVendorLead);
const mockRecordHit = vi.mocked(recordHit);
const mockGetOwned = vi.mocked(getOwnedSimulationRow);
const mockRetrieve = vi.mocked(retrieveSimulationOutput);
const mockMatchProducts = vi.mocked(matchBatteryProducts);
const mockMatchManufacturers = vi.mocked(matchManufacturersForQuote);

// ── Fixtures and helpers ───────────────────────────────────────────────

const SITE_ON = {
  id: "ra-brand",
  siteSettings: { ...DEFAULT_SITE_SETTINGS, siteVendorOnly: true },
};

const SIM_INPUT_JSON = JSON.stringify({
  system: { topology: 4, controlMode: 1, latitude: -1.3 },
  load: {
    summerLoad: Array(24).fill(5),
    winterLoad: Array(24).fill(4),
    summerSigma: 0.5,
    winterSigma: 0.4,
    hemisphere: "north",
  },
  pv: {
    monthlyKtm: Array(12).fill(0.5),
    ambientTemp: Array(12).fill(25),
    kE: 0.9, kM: 0.95, pStc: 10000, pInv: 10000,
    gamma: -0.004, effPv: 0.85, pvCoupling: "DC",
    tilt: 15, azimuth: 0, albedo: 0.2,
  },
  battery: {
    nBatt: 4, vDc: 48, currents: [10, 20], times: [20, 10],
    socMin: 0.2, socCyc: 0.8, soc0: 0.5, effConv: 0.95,
    pSet: 0, tSet: [0, 0],
  },
  generator: { nGen: 1, pGen: 30, lMin: 0.3, eFuel: 0.3, chgEff: 0.8, cFuel: 0.65 },
  seed: 42,
});

const SIM_OUTPUT = {
  summary: {
    totalEnergyDemand: 40000,
    energyUnsupplied: 200,
    unsuppliedPercent: 0.5,
    pvOutput: { totalGHI: 60000, totalIncident: 55000, totalPV: 18000, usefulPV: 14000, excessPV: 4000 },
    batterySupplied: 6000,
    generatorOutput: { loadSupplied: 20000, excessGen: 1000, fuelUsed: 6000 },
  },
};

interface Statement {
  sql: string;
  bindArgs: unknown[];
}

interface DbStub {
  db: unknown;
  statements: Statement[];
}

/** A recording D1 stub: the scope query returns `siteIds`; cost-analysis reads its fixed rows. */
function makeDb(siteIds: number[]): DbStub {
  const statements: Statement[] = [];
  const prepare = vi.fn((sql: string) => {
    const entry: Statement = { sql, bindArgs: [] };
    statements.push(entry);
    const stmt = {
      bind: vi.fn((...args: unknown[]) => {
        entry.bindArgs = args;
        return stmt;
      }),
      first: vi.fn(async () => {
        if (sql.includes("SELECT 1 AS x")) return { x: 1 };
        if (sql.includes("r2_key")) return { r2_key: "r2-key", input_json: SIM_INPUT_JSON };
        if (sql.includes("project_context_id FROM hybrid_simulations")) return { project_context_id: null };
        if (sql.includes("location_json FROM project_contexts")) return { location_json: null };
        return null;
      }),
      all: vi.fn(async () => ({
        results: sql.includes("FROM manufacturers m") ? siteIds.map((id) => ({ id })) : [],
      })),
      run: vi.fn(async () => ({ success: true, meta: {} })),
    };
    return stmt;
  });
  return { db: { prepare }, statements };
}

interface EnvStub {
  DB: unknown;
  WORKFLOW_OUTPUTS: unknown;
  AI_CACHE: null;
}

function setEnv(db: unknown): EnvStub {
  const env: EnvStub = { DB: db, WORKFLOW_OUTPUTS: {}, AI_CACHE: null };
  envState.env = env;
  return env;
}

function authFor(tenant: unknown) {
  return {
    success: true,
    anon: false,
    context: { authMethod: "session", userId: "user-1", tenantId: (tenant as { id: string }).id },
    tenant,
  };
}

interface MockResponse {
  body: {
    success: boolean;
    result?: Record<string, unknown>;
    error?: { type: string; message: string; details?: Record<string, unknown> };
  };
  status: number;
}

const responseOf = (response: unknown): MockResponse => response as MockResponse;

function requestStub(url: string, body: unknown, headers: Record<string, string> = {}) {
  return {
    url,
    headers: new Headers(headers),
    json: async () => body,
  };
}

const leadBody = (vendorId: number) => ({
  vendorId,
  triggerType: "calculator_match",
  systemSpec: { pv_kw: 5, battery_kwh: 10 },
  locationSummary: { country: "NZ", region: "NI" },
  contactDetails: { name: "RA 896", email: "ra896@e2e.invalid" },
});

const vendorLeadsUrl = "https://ra-brand/api/v1/vendor-leads";

beforeEach(() => {
  vi.clearAllMocks();
  tenantState.tenant = { id: "ebatt" };
  authState.result = null;
  mockInsert.mockResolvedValue({ id: "lead-1" } as never);
  mockGetOwned.mockResolvedValue({ id: "sim-1", status: "completed", user_id: "user-1" } as never);
  mockRetrieve.mockResolvedValue(SIM_OUTPUT as never);
});

// ── Vendor leads (cases 11–13) ─────────────────────────────────────────

describe("POST /api/v1/vendor-leads on a siteVendorOnly site", () => {
  it("case 11: a vendor outside the site set answers the existing 404 and writes nothing", async () => {
    const { db, statements } = makeDb([7]);
    setEnv(db);
    authState.result = authFor(SITE_ON);
    tenantState.tenant = SITE_ON;

    const response = responseOf(
      await vendorLeadPost(requestStub(vendorLeadsUrl, leadBody(9), { "cf-connecting-ip": "10.0.0.1" }) as never),
    );

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.error?.message).toBe("vendor_not_found");
    expect(statements.some((s) => s.sql.includes("FROM manufacturers m"))).toBe(true);
    expect(mockInsert).not.toHaveBeenCalled();
    expect(mockRecordHit).not.toHaveBeenCalled();
  });

  it("case 12: a site vendor is admitted for an authed and for an anonymous caller", async () => {
    const { db } = makeDb([7]);
    setEnv(db);
    tenantState.tenant = SITE_ON;
    authState.result = authFor(SITE_ON);

    const authed = responseOf(
      await vendorLeadPost(requestStub(vendorLeadsUrl, leadBody(7), { "cf-connecting-ip": "10.0.0.2" }) as never),
    );
    expect(authed.status).toBe(200);
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(mockInsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ vendorId: 7, userId: "user-1" }));
    expect(mockRecordHit).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    mockInsert.mockResolvedValue({ id: "lead-2" } as never);
    authState.result = {
      success: true,
      anon: true,
      context: { authMethod: "anon", tenantId: SITE_ON.id, anonId: "anon-1" },
      tenant: SITE_ON,
    };

    const anon = responseOf(
      await vendorLeadPost(requestStub(vendorLeadsUrl, leadBody(7), { "cf-connecting-ip": "10.0.0.3" }) as never),
    );
    expect(anon.status).toBe(200);
    expect(mockInsert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ vendorId: 7, userId: null }));
  });

  it("case 13: an empty site set refuses every id; with the setting off the scope SQL is never prepared", async () => {
    const on = makeDb([]);
    setEnv(on.db);
    tenantState.tenant = SITE_ON;
    authState.result = authFor(SITE_ON);

    const refused = responseOf(
      await vendorLeadPost(requestStub(vendorLeadsUrl, leadBody(7), { "cf-connecting-ip": "10.0.0.4" }) as never),
    );
    expect(refused.status).toBe(404);
    expect(mockInsert).not.toHaveBeenCalled();

    const off = makeDb([7]);
    setEnv(off.db);
    tenantState.tenant = { id: "ebatt" };
    authState.result = authFor({ id: "ebatt" });
    mockInsert.mockResolvedValue({ id: "lead-3" } as never);

    const admitted = responseOf(
      await vendorLeadPost(requestStub(vendorLeadsUrl, leadBody(7), { "cf-connecting-ip": "10.0.0.5" }) as never),
    );
    expect(admitted.status).toBe(200);
    expect(off.statements.some((s) => s.sql.includes("FROM manufacturers m"))).toBe(false);
    expect(off.statements.some((s) => s.sql.includes("SELECT 1 AS x FROM manufacturers"))).toBe(true);
  });
});

// ── Cost analysis local suppliers (cases 14–16) ────────────────────────

const costUrl = "https://ra-brand/api/v1/hybrid/cost-analysis";

function vendorsStatement(statements: Statement[]): Statement | undefined {
  return statements.find((s) => s.sql.includes("JOIN manufacturers m ON m.id = vl.manufacturer_id"));
}

describe("cost-analysis localSuppliers on a siteVendorOnly site", () => {
  it("case 14: an empty site set returns no suppliers and prepares no vendor_listings read", async () => {
    const { db, statements } = makeDb([]);
    setEnv(db);
    tenantState.tenant = SITE_ON;

    const response = responseOf(await costPost(requestStub(costUrl, { simulationId: "sim-1", countryCode: "NZ" }) as never));

    expect(response.status).toBe(200);
    expect(response.body.result?.localSuppliers).toEqual([]);
    expect(vendorsStatement(statements)).toBeUndefined();
  });

  it("case 15: a populated site set adds the id predicate and binds the ids after the three values (GET and POST)", async () => {
    const { db, statements } = makeDb([7, 9]);
    setEnv(db);
    tenantState.tenant = SITE_ON;

    const getResponse = responseOf(
      await costGet(
        requestStub(`${costUrl}?simulationId=sim-1&countryCode=NZ&regionCode=NI`, undefined) as never,
      ),
    );
    expect(getResponse.status).toBe(200);
    const getStatement = vendorsStatement(statements);
    expect(getStatement?.sql).toContain("AND vl.manufacturer_id IN (?, ?)");
    expect(getStatement?.bindArgs).toEqual(["NZ", "NI", "NI", 7, 9]);

    const post = makeDb([7, 9]);
    setEnv(post.db);
    const postResponse = responseOf(
      await costPost(
        requestStub(costUrl, { simulationId: "sim-1", countryCode: "NZ", regionCode: "NI" }) as never,
      ),
    );
    expect(postResponse.status).toBe(200);
    const postStatement = vendorsStatement(post.statements);
    expect(postStatement?.sql).toContain("AND vl.manufacturer_id IN (?, ?)");
    expect(postStatement?.bindArgs).toEqual(["NZ", "NI", "NI", 7, 9]);
  });

  it("case 16: with the setting off the SQL keeps no id predicate and binds three values", async () => {
    const { db, statements } = makeDb([7, 9]);
    setEnv(db);
    tenantState.tenant = { id: "ebatt" };

    const response = responseOf(
      await costGet(
        requestStub(`${costUrl}?simulationId=sim-1&countryCode=NZ&regionCode=NI`, undefined) as never,
      ),
    );
    expect(response.status).toBe(200);
    const statement = vendorsStatement(statements);
    expect(statement?.sql).not.toContain("manufacturer_id IN");
    expect(statement?.bindArgs).toEqual(["NZ", "NI", "NI"]);
  });
});

// ── Quick-design vendor list (case 17) ─────────────────────────────────

const matchUrl = "https://ra-brand/api/v1/calculate/hybrid/match-products";
const matchBody = {
  chemistry: "LiFePO4",
  nominalVoltage: 48,
  estimatedCapacityKwh: 10,
  requiredUnits: 1,
};
const MATCHES = [3, 7, 9, 11].map((manufacturerId) => ({ manufacturerId }));

async function matchVendors(): Promise<{ products: unknown; ids: number[] }> {
  const response = responseOf(
    await matchPost(
      requestStub(matchUrl, matchBody, { "cf-connecting-ip": "10.0.0.6" }) as never,
    ),
  );
  expect(response.status).toBe(200);
  const vendors = (response.body.result?.vendors ?? []) as Array<{ manufacturerId: number }>;
  return { products: response.body.result?.products, ids: vendors.map((v) => v.manufacturerId) };
}

describe("POST /api/v1/calculate/hybrid/match-products on a siteVendorOnly site", () => {
  beforeEach(() => {
    mockMatchProducts.mockResolvedValue([{ id: "product-1" }] as never);
    mockMatchManufacturers.mockResolvedValue({ matches: MATCHES } as never);
  });

  it("case 17: filters to the site set before the top-three slice, and keeps the setting-off order", async () => {
    const on = makeDb([7, 11]);
    setEnv(on.db);
    tenantState.tenant = SITE_ON;
    const filtered = await matchVendors();
    expect(filtered.ids).toEqual([7, 11]);
    expect(filtered.products).toEqual([{ id: "product-1" }]);

    const empty = makeDb([]);
    setEnv(empty.db);
    tenantState.tenant = SITE_ON;
    const none = await matchVendors();
    expect(none.ids).toEqual([]);
    expect(none.products).toEqual([{ id: "product-1" }]);

    const off = makeDb([7, 11]);
    setEnv(off.db);
    tenantState.tenant = { id: "ebatt" };
    const platform = await matchVendors();
    expect(platform.ids).toEqual([3, 7, 9]);
    expect(platform.products).toEqual([{ id: "product-1" }]);
  });
});
