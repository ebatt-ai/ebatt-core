/**
 * Vendor technical-schedule READ API tests (EBATT-333 Sprint 4, SPEC §Sprint 4).
 *
 * GET /api/v1/manufacturer/rfqs/[id]/schedules                      (list)
 * GET /api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download (blank bytes)
 *
 * Mocks the manufacturer auth middleware, the RFQ-authz JOIN
 * (`getManufacturerRfqById`), and the schedule-queries link layer; the only real
 * DB touch is the download route's current-version lookup, driven by a
 * configurable `first()` mock. Mirrors src/__tests__/api/quotes-schedules.test.ts.
 *
 * Cases (map 1:1 to the Sprint 4 plan §3):
 *   1. list — targeted vendor sees blanks → 200
 *   2. list — cross-vendor filter (SPEC §7 invariant e): blank + own only, never other
 *   3. list — non-targeted vendor → 404
 *   4. download — targeted vendor, valid blank → 200 + attachment header
 *   5. download — completed link → 404
 *   6. download — link from another RFQ → 404
 *   7. download — non-targeted vendor → 404
 *   8. unauthenticated → 401 on both routes
 *   9. download — filename sanitization (SPEC:447)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// --- Mocks ---

const mockAuth = vi.fn();
vi.mock("@/lib/api/manufacturer-auth-middleware", () => ({
  authenticateManufacturerRequest: (...args: unknown[]) => mockAuth(...args),
}));

const mockGetRfq = vi.fn();
vi.mock("@/lib/quotes/manufacturer-queries", () => ({
  getManufacturerRfqById: (...args: unknown[]) => mockGetRfq(...args),
}));

const mockListSchedules = vi.fn();
const mockGetLink = vi.fn();
vi.mock("@/lib/quotes/schedule-queries", () => ({
  listScheduleDocsForRfq: (...args: unknown[]) => mockListSchedules(...args),
  getScheduleLink: (...args: unknown[]) => mockGetLink(...args),
}));

// --- Env / DB / R2 mock ---
// The download route's only direct DB call is the current-version lookup; its
// `first()` resolves to `mockVersionFirst`. R2 `get()` resolves to `mockR2Get`.
const mockVersionFirst = vi.fn();
const mockDb = {
  prepare: vi.fn(() => ({
    bind: vi.fn(() => ({
      first: mockVersionFirst,
    })),
  })),
};
const mockR2Get = vi.fn();
const mockBucket = { get: mockR2Get };

function mfrAuth(manufacturerId: number, role = "sales_rep") {
  return {
    success: true,
    context: {
      manufacturerId,
      manufacturerUserId: `mu-${manufacturerId}`,
      email: `vendor${manufacturerId}@example.com`,
      role,
      sessionId: "sess-1",
    },
  };
}

function scheduleRow(overrides: Record<string, unknown> = {}) {
  return {
    linkId: "link-1",
    quoteRequestId: "rfq-1",
    manufacturerId: null,
    manufacturerName: null,
    direction: "blank",
    docId: "doc-1",
    title: "sched.pdf",
    filename: "sched.pdf",
    fileSizeBytes: 4,
    createdBy: "owner-1",
    createdAt: 1000,
    ...overrides,
  };
}

function listReq(quoteId: string): NextRequest {
  return new NextRequest(
    `https://ebatt.ai/api/v1/manufacturer/rfqs/${quoteId}/schedules`,
  );
}

function downloadReq(quoteId: string, scheduleId: string): NextRequest {
  return new NextRequest(
    `https://ebatt.ai/api/v1/manufacturer/rfqs/${quoteId}/schedules/${scheduleId}/download`,
  );
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb, PROJECT_DOCS: mockBucket } };
  // Happy-path defaults; individual tests override as needed.
  mockAuth.mockImplementation(async () => mfrAuth(5));
  mockGetRfq.mockResolvedValue({ id: "rfq-1", quoteNumber: "RFQ-0001" });
  mockVersionFirst.mockResolvedValue({
    r2_key: "objects/" + "a".repeat(64),
    filename: "sched.pdf",
    file_type: "application/pdf",
  });
  mockR2Get.mockResolvedValue({ body: new Uint8Array([0x25, 0x50, 0x44, 0x46]) });
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("GET /api/v1/manufacturer/rfqs/[id]/schedules (vendor list)", () => {
  it("case 1: targeted vendor → 200 listing the blank", async () => {
    mockListSchedules.mockResolvedValueOnce([scheduleRow()]);
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await GET(listReq("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.schedules).toHaveLength(1);
    expect(body.result.schedules[0].direction).toBe("blank");
  });

  it("case 2: cross-vendor filter — returns blank + own completion only, never another vendor's (SPEC §7 invariant e)", async () => {
    // Session vendor = 5. listScheduleDocsForRfq returns EVERY vendor's rows.
    mockAuth.mockImplementationOnce(async () => mfrAuth(5));
    mockListSchedules.mockResolvedValueOnce([
      scheduleRow({ linkId: "blank-1", manufacturerId: null, direction: "blank" }),
      scheduleRow({
        linkId: "own-1",
        manufacturerId: 5,
        manufacturerName: "Vendor Five",
        direction: "completed",
        docId: "doc-own",
      }),
      scheduleRow({
        linkId: "other-1",
        manufacturerId: 99,
        manufacturerName: "Vendor NinetyNine",
        direction: "completed",
        docId: "doc-other",
      }),
    ]);
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await GET(listReq("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    const returned = body.result.schedules as Array<{
      linkId: string;
      manufacturerId: number | null;
    }>;
    expect(returned).toHaveLength(2);
    const ids = returned.map((r) => r.linkId).sort();
    expect(ids).toEqual(["blank-1", "own-1"]);
    // The other vendor's completion (manufacturerId=99) must NOT be present.
    expect(returned.some((r) => r.manufacturerId === 99)).toBe(false);
  });

  it("case 3: non-targeted vendor → 404, schedules never listed", async () => {
    mockGetRfq.mockResolvedValueOnce(null);
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await GET(listReq("rfq-x"), {
      params: Promise.resolve({ id: "rfq-x" }),
    });
    expect(res.status).toBe(404);
    expect(mockListSchedules).not.toHaveBeenCalled();
  });

  it("case 8a: unauthenticated → 401, authz JOIN never reached", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/route"
    );
    const res = await GET(listReq("rfq-1"), {
      params: Promise.resolve({ id: "rfq-1" }),
    });
    expect(res.status).toBe(401);
    expect(mockGetRfq).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download (blank bytes)", () => {
  it("case 4: targeted vendor, valid blank → 200 with attachment header", async () => {
    mockGetLink.mockResolvedValueOnce(
      scheduleRow({ linkId: "link-1", direction: "blank", quoteRequestId: "rfq-1" }),
    );
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download/route"
    );
    const res = await GET(downloadReq("rfq-1", "link-1"), {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(mockR2Get).toHaveBeenCalledWith("objects/" + "a".repeat(64));
  });

  it("case 5: completed link → 404, R2 never read", async () => {
    mockGetLink.mockResolvedValueOnce(
      scheduleRow({
        linkId: "own-1",
        manufacturerId: 5,
        direction: "completed",
        quoteRequestId: "rfq-1",
      }),
    );
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download/route"
    );
    const res = await GET(downloadReq("rfq-1", "own-1"), {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "own-1" }),
    });
    expect(res.status).toBe(404);
    expect(mockR2Get).not.toHaveBeenCalled();
  });

  it("case 6: link from another RFQ → 404", async () => {
    mockGetLink.mockResolvedValueOnce(
      scheduleRow({ linkId: "link-1", direction: "blank", quoteRequestId: "rfq-other" }),
    );
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download/route"
    );
    const res = await GET(downloadReq("rfq-1", "link-1"), {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(404);
    expect(mockR2Get).not.toHaveBeenCalled();
  });

  it("case 7: non-targeted vendor → 404, link never read", async () => {
    mockGetRfq.mockResolvedValueOnce(null);
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download/route"
    );
    const res = await GET(downloadReq("rfq-1", "link-1"), {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(404);
    expect(mockGetLink).not.toHaveBeenCalled();
    expect(mockR2Get).not.toHaveBeenCalled();
  });

  it("case 8b: unauthenticated → 401, authz JOIN never reached", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Manufacturer authentication required",
      status: 401,
    });
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download/route"
    );
    const res = await GET(downloadReq("rfq-1", "link-1"), {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(401);
    expect(mockGetRfq).not.toHaveBeenCalled();
  });

  it("case 9: Content-Disposition filename is broadly sanitized (SPEC:447)", async () => {
    mockGetLink.mockResolvedValueOnce(
      scheduleRow({ linkId: "link-1", direction: "blank", quoteRequestId: "rfq-1" }),
    );
    mockVersionFirst.mockResolvedValueOnce({
      r2_key: "objects/" + "b".repeat(64),
      filename: 'ev il"\r\n name .pdf',
      file_type: "application/pdf",
    });
    const { GET } = await import(
      "@/app/api/v1/manufacturer/rfqs/[id]/schedules/[scheduleId]/download/route"
    );
    const res = await GET(downloadReq("rfq-1", "link-1"), {
      params: Promise.resolve({ id: "rfq-1", scheduleId: "link-1" }),
    });
    expect(res.status).toBe(200);
    const cd = res.headers.get("Content-Disposition") ?? "";
    // No CR/LF survive the sanitization (the header-injection vector), and the
    // filename between the wrapping quotes contains only [A-Za-z0-9._-].
    expect(cd).not.toMatch(/[\r\n]/);
    expect(cd).toMatch(/^attachment; filename="[\w.\-]+"$/);
  });
});
