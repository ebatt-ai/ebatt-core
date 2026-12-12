/**
 * EBATT-684 Sprint 2 — POST /api/v1/projects/[id]/design/from-standard-system (spec §4.4, cases 1–8).
 *
 * Sprint 4 adds case 10 (R7 product refs).
 *
 * Mocks auth, getProjectContext, the dc-origin module and product-refs; project-scope, response and the
 * escalation contract stay real. The real D1 behaviour of resolvePublishedDcSystemVersion and
 * writeDcEscalation is covered by the Sprint 1 dc-origin tests and the Sprint 6 probe.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetProject = vi.fn();
vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: (...args: unknown[]) => mockGetProject(...args),
}));

const mockResolve = vi.fn();
const mockWrite = vi.fn();
vi.mock("@/lib/project-context/dc-origin", () => ({
  resolvePublishedDcSystemVersion: (...args: unknown[]) => mockResolve(...args),
  writeDcEscalation: (...args: unknown[]) => mockWrite(...args),
}));

const mockProductRefs = vi.fn();
vi.mock("@/lib/dc-systems/product-refs", () => ({
  resolveDcProductRefs: (...args: unknown[]) => mockProductRefs(...args),
}));

import { POST } from "../route";
import { NO_PRODUCT_REFS } from "@/lib/dc-systems/escalation";

const CF_KEY = Symbol.for("__cloudflare-context__");
const PROJECT_ID = "pc-684";
const SYSTEM_ID = 684001;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const BASE_CONTEXT = {
  authMethod: "session",
  userId: "u-1",
  email: "u-1@ex.com",
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
};

function authAs(extra: Record<string, unknown> = {}): void {
  mockAuth.mockResolvedValue({ success: true, context: { ...BASE_CONTEXT, ...extra } });
}

const VIEWER_ACTOR = {
  actor: {
    org: { id: "org-x", slug: "x", kind: "business", name: "X" },
    membershipRole: "viewer",
    projectAccess: "team",
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: false,
  },
};

const PICK = { system: { id: SYSTEM_ID, name: "Std 110V" }, systemVersion: 2, totalCost: 1234 };

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    standardSystemId: SYSTEM_ID,
    version: 2,
    choice: "cheapest",
    result: {
      requirement: { requiredAh: 100 },
      recommendation: { cheapest: PICK, smallest: { ...PICK, totalCost: 2000 }, candidateCount: 3 },
    },
    input: null,
    ...overrides,
  };
}

const SELECTION = {
  designMode: "cabinet",
  cabinetMode: "library",
  cabinetId: "cab-1",
  clearancePreset: "data_centre",
  clearancesMm: { aboveTerminals: 254, rear: 50, side: 25, betweenBlocks: 10, shelfThickness: 20 },
  customCabinetMm: null,
  includeCharger: true,
  rackFrameId: null,
  seismicRequirement: null,
};

function post(body: unknown): Promise<Response> {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const req = new NextRequest(
    `https://ebatt.ai/api/v1/projects/${PROJECT_ID}/design/from-standard-system`,
    { method: "POST", body: raw, headers: { "Content-Type": "application/json" } },
  );
  return POST(req, { params: Promise.resolve({ id: PROJECT_ID }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: { DB: {} } };
  authAs();
  mockGetProject.mockResolvedValue({ id: PROJECT_ID, studioSelection: null });
  mockResolve.mockResolvedValue({
    id: SYSTEM_ID, version: 2, publisherOrgId: "org-pub", manufacturerId: null,
    chargerModel: null, batteryModel: null,
  });
  mockWrite.mockResolvedValue(true);
  mockProductRefs.mockResolvedValue(NO_PRODUCT_REFS);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_KEY];
  vi.restoreAllMocks();
});

describe("EBATT-684 escalation route — gates", () => {
  it("1: should answer 503 without DB, 401 unauthenticated, 403 for a viewer, never reading the project", async () => {
    (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: {} };
    expect((await post(validBody())).status).toBe(503);

    (globalThis as Record<symbol, unknown>)[CF_KEY] = { env: { DB: {} } };
    mockAuth.mockResolvedValueOnce({ success: false, error: "Authentication required", status: 401 });
    const unauth = await post(validBody());
    expect(unauth.status).toBe(401);
    expect((await unauth.json()).error.type).toBe("authentication_error");

    authAs(VIEWER_ACTOR);
    const viewer = await post(validBody());
    expect(viewer.status).toBe(403);
    expect((await viewer.json()).error.type).toBe("authorization_error");

    expect(mockGetProject).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("2: should answer 400 for bad JSON, a schema failure (with issues) and a pick mismatch, never reading the project", async () => {
    expect((await post("{not json")).status).toBe(400);

    const schema = await post(validBody({ choice: "biggest" }));
    expect(schema.status).toBe(400);
    const schemaJson = await schema.json();
    expect(schemaJson.error.type).toBe("validation_error");
    expect(Array.isArray(schemaJson.error.details.issues)).toBe(true);

    const wrongId = validBody({ standardSystemId: SYSTEM_ID + 1 });
    expect((await post(wrongId)).status).toBe(400);
    const wrongVersion = validBody({ version: 3 });
    expect((await post(wrongVersion)).status).toBe(400);

    expect(mockGetProject).not.toHaveBeenCalled();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it("3: should answer 404 for an unknown project before any dc_systems read", async () => {
    mockGetProject.mockResolvedValue(null);
    const res = await post(validBody());
    expect(res.status).toBe(404);
    expect((await res.json()).error.message).toBe("Project not found");
    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("4: should answer 409 validation_error when the version is not published, without writing", async () => {
    mockResolve.mockResolvedValue(null);
    const res = await post(validBody());
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toBe("This version of the standard system is not published");
    expect(mockResolve).toHaveBeenCalledWith({}, SYSTEM_ID, 2);
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe("EBATT-684 escalation route — write", () => {
  it("5: should write the origin from the row and the chosen slot only, and echo origin/choice/studioMode", async () => {
    const res = await post(validBody({ choice: "smallest" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result).toEqual({
      projectId: PROJECT_ID,
      origin: { standardSystemId: SYSTEM_ID, version: 2 },
      choice: "smallest",
      studioMode: "dc",
      productRefs: { charger: null, battery: null },
    });

    expect(mockWrite).toHaveBeenCalledTimes(1);
    const [db, id, scope, write] = mockWrite.mock.calls[0];
    expect(db).toEqual({});
    expect(id).toBe(PROJECT_ID);
    expect(scope).toEqual({ kind: "creator", userId: "u-1" });
    expect(write.origin).toEqual({ standardSystemId: SYSTEM_ID, version: 2 });
    expect(write.snapshot.cheapest).toBeNull();
    expect(write.snapshot.smallest).toEqual({ ...PICK, totalCost: 2000 });
    expect(write.snapshot.choice).toBe("smallest");
    expect(write.snapshot.escalatedAt).toMatch(ISO);
    expect(write.snapshot.savedAt).toBe(write.snapshot.escalatedAt);
    expect(write.studioSelection).toBeNull();
  });

  it("5b: should take the origin pair from the resolved row object, not from the body", async () => {
    // The pick check already forces body === row on id/version; a distinct row object proves the source.
    const row = { id: SYSTEM_ID, version: 2, publisherOrgId: "o", manufacturerId: 7, chargerModel: null, batteryModel: null };
    mockResolve.mockResolvedValue(row);
    await post(validBody());
    expect(mockWrite.mock.calls[0][3].origin).toEqual({ standardSystemId: row.id, version: row.version });
  });

  it("6: should set designMode 'dc' on a valid selection keeping every other key, and pass null for none", async () => {
    mockGetProject.mockResolvedValue({ id: PROJECT_ID, studioSelection: SELECTION });
    await post(validBody());
    expect(mockWrite.mock.calls[0][3].studioSelection).toEqual({ ...SELECTION, designMode: "dc" });

    mockGetProject.mockResolvedValue({ id: PROJECT_ID, studioSelection: null });
    await post(validBody());
    expect(mockWrite.mock.calls[1][3].studioSelection).toBeNull();
  });

  it("7: should answer 404 validation_error when the write matches no row", async () => {
    mockWrite.mockResolvedValue(false);
    const res = await post(validBody());
    expect(res.status).toBe(404);
    const json = await res.json();
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toBe("Project not found");
  });

  it("8: should answer a 500 envelope and log dc_escalation_error once when the write throws", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockWrite.mockRejectedValue(new Error("D1 down"));
    const res = await post(validBody());
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.type).toBe("internal_error");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toMatchObject({
      event: "dc_escalation_error",
      error: "D1 down",
    });
  });

  it("10: should store the resolved productRefs in the snapshot and echo them; a rejected resolver is a 500 with no write", async () => {
    const refs = {
      charger: { componentId: "eltek-flatpack-s-48-1000-he", voltageDc: 48 },
      battery: null,
    };
    const row = {
      id: SYSTEM_ID, version: 2, publisherOrgId: "o", manufacturerId: 7,
      chargerModel: "241122.105", batteryModel: null,
    };
    mockResolve.mockResolvedValue(row);
    mockProductRefs.mockResolvedValue(refs);
    const res = await post(validBody());
    expect(res.status).toBe(200);
    expect((await res.json()).result.productRefs).toEqual(refs);
    expect(mockProductRefs).toHaveBeenCalledWith({}, row);
    expect(mockWrite.mock.calls[0][3].snapshot.productRefs).toEqual(refs);

    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockWrite.mockClear();
    mockProductRefs.mockRejectedValue(new Error("power_components read failed"));
    const failed = await post(validBody());
    expect(failed.status).toBe(500);
    expect((await failed.json()).error.type).toBe("internal_error");
    expect(mockWrite).not.toHaveBeenCalled();
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toMatchObject({ event: "dc_escalation_error" });
  });
});
