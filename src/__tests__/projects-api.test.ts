/**
 * Tests for ProjectContext API routes (EBATT-201).
 * 16 integration tests covering POST, GET, PATCH, archive/restore.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock auth middleware
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));

// Mock project-context queries
vi.mock("@/lib/project-context/queries", () => ({
  createProjectContext: vi.fn(),
  getProjectContext: vi.fn(),
  listProjectContexts: vi.fn(),
  patchProjectContext: vi.fn(),
  archiveProjectContext: vi.fn(),
  restoreProjectContext: vi.fn(),
}));

const mockDb = {} as any;

beforeEach(() => {
  vi.clearAllMocks();
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mockDb },
  };
});

import { POST, GET } from "@/app/api/v1/projects/route";
import { GET as GET_SINGLE, PATCH } from "@/app/api/v1/projects/[id]/route";
import { PATCH as PATCH_ARCHIVE } from "@/app/api/v1/projects/[id]/archive/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  createProjectContext,
  getProjectContext,
  listProjectContexts,
  patchProjectContext,
  archiveProjectContext,
  restoreProjectContext,
} from "@/lib/project-context/queries";
// EBATT-296: real (unmocked) hydrate column map + strict patch schema — used to
// pin the selectedCandidateIndex scalar-column bind and Zod boundary (fallback F2).
import { camelToColumn, isJsonColumn } from "@/lib/project-context/hydrate";
import { ProjectContextPatchSchema } from "@/lib/project-context/schemas";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { NextRequest } from "next/server";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockCreate = createProjectContext as ReturnType<typeof vi.fn>;
const mockGet = getProjectContext as ReturnType<typeof vi.fn>;
const mockList = listProjectContexts as ReturnType<typeof vi.fn>;
const mockPatch = patchProjectContext as ReturnType<typeof vi.fn>;
const mockArchive = archiveProjectContext as ReturnType<typeof vi.fn>;
const mockRestore = restoreProjectContext as ReturnType<typeof vi.fn>;

const AUTH_OK = {
  success: true,
  context: {
    userId: "user-1",
    email: "test@ebatt.ai",
    tenantId: "ebatt",
    role: "user",
    authMethod: "session" as const,
    rateLimitTier: "free" as const,
  },
  tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
};

const SAMPLE_PROJECT = {
  id: "proj-1",
  userId: "user-1",
  name: "Test Project",
  projectType: "battery",
  application: null,
  stage: 1,
  createdAt: "2026-04-17T00:00:00Z",
  updatedAt: "2026-04-17T00:00:00Z",
  archivedAt: null,
};

function makePostRequest(body: unknown): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function makeGetRequest(params = ""): NextRequest {
  return new NextRequest(`https://ebatt.ai/api/v1/projects${params}`, {
    method: "GET",
  });
}

function makeIdRequest(id: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(`https://ebatt.ai/api/v1/projects/${id}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function idParams(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

describe("POST /api/v1/projects", () => {
  it("should create a project and return 201", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockCreate.mockResolvedValue(SAMPLE_PROJECT);

    const res = await POST(makePostRequest({ name: "Test Project" }));
    const data = await res.json();

    expect(res.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.result.project.name).toBe("Test Project");
    expect(mockCreate).toHaveBeenCalledWith(mockDb, { kind: "creator", userId: "user-1" }, "ebatt", {
      name: "Test Project",
      projectType: "battery",
    });
  });

  it("should return 400 for missing name", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);

    const res = await POST(makePostRequest({}));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
  });

  it("should return 400 for unknown fields (strict schema)", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);

    const res = await POST(makePostRequest({ name: "Test", unknown: "field" }));
    expect(res.status).toBe(400);
  });

  it("should return 401 for unauthenticated requests", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Not authenticated",
      status: 401,
    });

    const res = await POST(makePostRequest({ name: "Test" }));
    expect(res.status).toBe(401);
  });

  // BUG-FIX-147: country/region forwarded to createProjectContext
  it("should forward country='AU' to createProjectContext", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockCreate.mockResolvedValue(SAMPLE_PROJECT);

    const res = await POST(
      makePostRequest({ name: "AU Project", country: "AU" }),
    );

    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledWith(
      mockDb,
      { kind: "creator", userId: "user-1" },
      "ebatt",
      expect.objectContaining({ name: "AU Project", country: "AU" }),
    );
  });

  it("should reject lowercase / non-alpha2 country with 400", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);

    const res = await POST(
      makePostRequest({ name: "Bad Country", country: "zz" }),
    );

    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.type).toBe("validation_error");
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should forward region alongside country", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockCreate.mockResolvedValue(SAMPLE_PROJECT);

    const res = await POST(
      makePostRequest({
        name: "AU Project",
        country: "AU",
        region: "Victoria",
      }),
    );

    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledWith(
      mockDb,
      { kind: "creator", userId: "user-1" },
      "ebatt",
      expect.objectContaining({ country: "AU", region: "Victoria" }),
    );
  });
});

describe("GET /api/v1/projects", () => {
  it("should list projects with pagination", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockList.mockResolvedValue({
      items: [SAMPLE_PROJECT],
      total: 1,
    });

    const res = await GET(makeGetRequest("?limit=5&offset=0"));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.projects).toHaveLength(1);
    expect(data.result.total).toBe(1);
  });

  it("should pass includeArchived to query", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockList.mockResolvedValue({ items: [], total: 0 });

    await GET(makeGetRequest("?includeArchived=true"));

    expect(mockList).toHaveBeenCalledWith(mockDb, { kind: "creator", userId: "user-1" }, {
      includeArchived: true,
      limit: 50,
      offset: 0,
    });
  });
});

describe("GET /api/v1/projects/[id]", () => {
  it("should return project for owner", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockGet.mockResolvedValue(SAMPLE_PROJECT);

    const res = await GET_SINGLE(makeIdRequest("proj-1", "GET"), idParams("proj-1"));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.project.id).toBe("proj-1");
    expect(mockGet).toHaveBeenCalledWith(mockDb, "proj-1", { kind: "creator", userId: "user-1" });
  });

  it("should return 404 for non-existent or different user", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockGet.mockResolvedValue(null);

    const res = await GET_SINGLE(makeIdRequest("proj-999", "GET"), idParams("proj-999"));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/v1/projects/[id]", () => {
  it("should update a field and return updated project", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockPatch.mockResolvedValue({ ...SAMPLE_PROJECT, name: "Updated" });

    const res = await PATCH(
      makeIdRequest("proj-1", "PATCH", { name: "Updated" }),
      idParams("proj-1"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.project.name).toBe("Updated");
  });

  it("should return 400 for empty patch body", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);

    const res = await PATCH(makeIdRequest("proj-1", "PATCH", {}), idParams("proj-1"));
    expect(res.status).toBe(400);
  });

  it("should return 400 for unknown fields (strict schema)", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);

    const res = await PATCH(
      makeIdRequest("proj-1", "PATCH", { unknownField: "value" }),
      idParams("proj-1"),
    );
    expect(res.status).toBe(400);
  });

  it("should return 404 for non-existent project", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockPatch.mockResolvedValue(null);

    const res = await PATCH(
      makeIdRequest("proj-999", "PATCH", { name: "Test" }),
      idParams("proj-999"),
    );
    expect(res.status).toBe(404);
  });

  // EBATT-245: new Design Studio fields round-trip through the PATCH boundary
  // EBATT-818 case 7: the port's optional airflow rides the same boundary. The
  // route validates with ProjectContextPatchSchema and forwards parsed.data; the
  // SQL bind is mocked here (fallback F2), so this pins acceptance + forwarding,
  // not the D1 column.
  it("should accept sectorPreset + ventPorts and return them on read-back", async () => {
    const ventPorts = [
      { id: "port-1", wall: "north", offset: 0.5, type: "inlet", heightM: 0.3, airflow: "fan" },
    ];
    mockAuth.mockResolvedValue(AUTH_OK);
    mockPatch.mockResolvedValue({
      ...SAMPLE_PROJECT,
      sectorPreset: "telecom",
      ventPorts,
    });

    const res = await PATCH(
      makeIdRequest("proj-1", "PATCH", { sectorPreset: "telecom", ventPorts }),
      idParams("proj-1"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mockPatch).toHaveBeenCalledWith(
      mockDb,
      "proj-1",
      { kind: "creator", userId: "user-1" },
      expect.objectContaining({ sectorPreset: "telecom", ventPorts }),
    );
    expect(data.result.project.sectorPreset).toBe("telecom");
    expect(data.result.project.ventPorts).toEqual(ventPorts);
  });

  // ── EBATT-296: selectedCandidateIndex persistence chain ────────────────────
  // The harness mocks patchProjectContext, so the SQL bind itself isn't
  // observable here (fallback F2). We pin instead: (a) the real PATCH route +
  // real strict Zod accept the camelCase key and forward it, and (b) that
  // camelToColumn maps it to a plain scalar column (not a *_json path) — which
  // is exactly what makes patchProjectContext bind it as a scalar, not
  // JSON.stringify it. The hydrate round-trip (spec case 4) is pinned in
  // schema-delta-hydrate.test.ts, which owns the exhaustive-row helper.
  it("should accept selectedCandidateIndex and forward it as a scalar column (case 1)", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockPatch.mockResolvedValue({ ...SAMPLE_PROJECT, selectedCandidateIndex: 2 });

    const res = await PATCH(
      makeIdRequest("proj-1", "PATCH", { selectedCandidateIndex: 2 }),
      idParams("proj-1"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(mockPatch).toHaveBeenCalledWith(
      mockDb,
      "proj-1",
      { kind: "creator", userId: "user-1" },
      expect.objectContaining({ selectedCandidateIndex: 2 }),
    );
    expect(data.result.project.selectedCandidateIndex).toBe(2);
    // Scalar-column contract: camelToColumn resolves to a non-JSON column, so
    // patchProjectContext binds `selected_candidate_index = 2` (raw), not JSON.
    expect(camelToColumn.selectedCandidateIndex).toBe("selected_candidate_index");
    expect(isJsonColumn("selected_candidate_index")).toBe(false);
  });

  it("should accept an explicit selectedCandidateIndex: null clear (case 2)", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockPatch.mockResolvedValue({ ...SAMPLE_PROJECT, selectedCandidateIndex: null });

    const res = await PATCH(
      makeIdRequest("proj-1", "PATCH", { selectedCandidateIndex: null }),
      idParams("proj-1"),
    );

    expect(res.status).toBe(200);
    expect(mockPatch).toHaveBeenCalledWith(
      mockDb,
      "proj-1",
      { kind: "creator", userId: "user-1" },
      expect.objectContaining({ selectedCandidateIndex: null }),
    );
  });

  it("should reject negative / non-integer selectedCandidateIndex with 400 (case 3)", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);

    const negative = await PATCH(
      makeIdRequest("proj-1", "PATCH", { selectedCandidateIndex: -1 }),
      idParams("proj-1"),
    );
    expect(negative.status).toBe(400);

    const fractional = await PATCH(
      makeIdRequest("proj-1", "PATCH", { selectedCandidateIndex: 1.5 }),
      idParams("proj-1"),
    );
    expect(fractional.status).toBe(400);

    // Zod rejected before any DB call.
    expect(mockPatch).not.toHaveBeenCalled();

    // Boundary pinned directly (F2): strict Zod accepts >= 0 ints and null,
    // rejects negative and fractional values.
    expect(ProjectContextPatchSchema.safeParse({ selectedCandidateIndex: 2 }).success).toBe(true);
    expect(ProjectContextPatchSchema.safeParse({ selectedCandidateIndex: null }).success).toBe(true);
    expect(ProjectContextPatchSchema.safeParse({ selectedCandidateIndex: -1 }).success).toBe(false);
    expect(ProjectContextPatchSchema.safeParse({ selectedCandidateIndex: 1.5 }).success).toBe(false);
  });
});

describe("PATCH /api/v1/projects/[id]/archive", () => {
  it("should archive a project with empty body", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockArchive.mockResolvedValue(true);
    mockGet.mockResolvedValue({ ...SAMPLE_PROJECT, archivedAt: "2026-04-17T10:00:00Z" });

    const res = await PATCH_ARCHIVE(
      makeIdRequest("proj-1", "PATCH", {}),
      idParams("proj-1"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.archivedAt).toBe("2026-04-17T10:00:00Z");
    expect(mockArchive).toHaveBeenCalledWith(mockDb, "proj-1", { kind: "creator", userId: "user-1" });
  });

  it("should restore a project with { restore: true }", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockRestore.mockResolvedValue(true);
    mockGet.mockResolvedValue({ ...SAMPLE_PROJECT, archivedAt: null });

    const res = await PATCH_ARCHIVE(
      makeIdRequest("proj-1", "PATCH", { restore: true }),
      idParams("proj-1"),
    );
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data.result.archivedAt).toBeNull();
    expect(mockRestore).toHaveBeenCalledWith(mockDb, "proj-1", { kind: "creator", userId: "user-1" });
  });

  it("should return 404 when archive fails (not found or already archived)", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockArchive.mockResolvedValue(false);

    const res = await PATCH_ARCHIVE(
      makeIdRequest("proj-999", "PATCH", {}),
      idParams("proj-999"),
    );
    expect(res.status).toBe(404);
  });
});

describe("Cross-cutting concerns", () => {
  it("should include Cache-Control: no-store on all responses", async () => {
    mockAuth.mockResolvedValue(AUTH_OK);
    mockList.mockResolvedValue({ items: [], total: 0 });

    const res = await GET(makeGetRequest());
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });
});

// ── EBATT-673 Sprint 3 — org scope at every project route call site ──────────
const BUSINESS_ORG = {
  id: "org_kereru",
  slug: "kereru",
  kind: "business" as const,
  name: "Kereru Power",
};

function actorContext(overrides: Partial<ActorContext> = {}): ActorContext {
  return {
    org: BUSINESS_ORG,
    membershipRole: "member",
    projectAccess: "team",
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: false,
    ...overrides,
  };
}

function authWithActor(actor: ActorContext) {
  return {
    ...AUTH_OK,
    context: { ...AUTH_OK.context, actor },
  };
}

const ORG_SCOPE = {
  kind: "org" as const,
  userId: "user-1",
  orgId: "org_kereru",
  projectAccess: "team" as const,
  role: "member" as const,
};

describe("EBATT-673 Sprint 3 — project routes pass the org scope", () => {
  it("refuses a viewer with 403 authorization_error and never creates", async () => {
    mockAuth.mockResolvedValue(
      authWithActor(actorContext({ membershipRole: "viewer" })),
    );

    const res = await POST(makePostRequest({ name: "Viewer project" }));
    const data = await res.json();

    expect(res.status).toBe(403);
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(
      "Your role in this organisation can view projects but not create them.",
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("passes the org scope to createProjectContext for a member", async () => {
    mockAuth.mockResolvedValue(authWithActor(actorContext()));
    mockCreate.mockResolvedValue(SAMPLE_PROJECT);

    const res = await POST(makePostRequest({ name: "Member project" }));

    expect(res.status).toBe(201);
    expect(mockCreate).toHaveBeenCalledWith(
      mockDb,
      ORG_SCOPE,
      "ebatt",
      expect.objectContaining({ name: "Member project" }),
    );
  });

  it("passes the org scope to the list and the single read", async () => {
    mockAuth.mockResolvedValue(authWithActor(actorContext()));
    mockList.mockResolvedValue({ items: [SAMPLE_PROJECT], total: 1 });
    mockGet.mockResolvedValue(SAMPLE_PROJECT);

    await GET(makeGetRequest());
    await GET_SINGLE(makeIdRequest("proj-1", "GET"), idParams("proj-1"));

    expect(mockList).toHaveBeenCalledWith(mockDb, ORG_SCOPE, expect.any(Object));
    expect(mockGet).toHaveBeenCalledWith(mockDb, "proj-1", ORG_SCOPE);
  });

  it("resolves an operator-staff actor to the personal org (A2)", async () => {
    mockAuth.mockResolvedValue(
      authWithActor(
        actorContext({
          org: { id: "org_ebatt", slug: "ebatt", kind: "operator", name: "eBatt" },
          membershipRole: "owner",
          projectAccess: "all",
          isOperatorStaff: true,
        }),
      ),
    );
    mockList.mockResolvedValue({ items: [], total: 0 });

    await GET(makeGetRequest());

    expect(mockList).toHaveBeenCalledWith(
      mockDb,
      {
        kind: "org",
        userId: "user-1",
        orgId: "org_u_user-1",
        projectAccess: "all",
        role: "owner",
      },
      expect.any(Object),
    );
  });

  it("returns 404 when a viewer's rename matches no write clause", async () => {
    mockAuth.mockResolvedValue(
      authWithActor(actorContext({ membershipRole: "viewer" })),
    );
    mockPatch.mockResolvedValue(null);

    const res = await PATCH(
      makeIdRequest("proj-1", "PATCH", { name: "Nope" }),
      idParams("proj-1"),
    );

    expect(res.status).toBe(404);
    expect(mockPatch).toHaveBeenCalledWith(
      mockDb,
      "proj-1",
      expect.objectContaining({ kind: "org", role: "viewer" }),
      expect.objectContaining({ name: "Nope" }),
    );
  });

  it("passes one and the same scope to archive/restore and the re-read", async () => {
    mockAuth.mockResolvedValue(authWithActor(actorContext()));
    mockArchive.mockResolvedValue(true);
    mockGet.mockResolvedValue({ ...SAMPLE_PROJECT, archivedAt: "2026-04-17T10:00:00Z" });

    await PATCH_ARCHIVE(makeIdRequest("proj-1", "PATCH", {}), idParams("proj-1"));

    const archiveScope = mockArchive.mock.calls[0][2];
    const rereadScope = mockGet.mock.calls[0][2];
    expect(archiveScope).toEqual(ORG_SCOPE);
    expect(rereadScope).toEqual(ORG_SCOPE);
  });
});
