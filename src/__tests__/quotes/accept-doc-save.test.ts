/**
 * EBATT-672 Sprint 2 — the legacy accept no longer files QUOTE_RESPONSE.
 *
 * Verifies `acceptQuoteResponse` renders nothing and saves nothing (the browser
 * filer does that from the 200, `file-quote-response.test.ts`), and that the 200
 * result gains exactly `projectId` + `acceptedAt` while every existing key is
 * unchanged. The `@react-pdf/renderer` and `doc-register/save` mocks are kept as
 * spies so a reintroduced server render or save fails this file.
 *
 * Note: EBATT-047 PurchaseOrderPDF.tsx is a client download artefact and is NOT
 * persisted from the acceptance route, before or after this change.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const saveMock = vi.fn();
vi.mock("@/lib/doc-register/save", () => ({
  saveGeneratedDocument: (...args: unknown[]) => saveMock(...args),
  SaveValidationError: class extends Error {},
}));

const toBlobMock = vi.fn();
vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({ toBlob: toBlobMock }),
  Document: () => null,
  Page: () => null,
  View: () => null,
  Text: () => null,
  StyleSheet: { create: (s: unknown) => s },
}));

import { acceptQuoteResponse } from "@/lib/quotes/acceptance-queries";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

const TENANT_ID = "ebatt";
const USER_ID = "user-acc-1";
const QUOTE_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const RESPONSE_ID = "resp-acc-001";
const PROJECT_ID = "proj-acc-001";
const NOW_S = 1709827200;

function makeQuoteRow(overrides: Record<string, unknown> = {}) {
  return {
    id: QUOTE_ID,
    user_id: USER_ID,
    status: "responses_received",
    accepted_response_id: null,
    project_id: PROJECT_ID,
    ...overrides,
  };
}

function makeResponseRow() {
  return {
    id: RESPONSE_ID,
    quote_request_id: QUOTE_ID,
    status: "submitted",
    valid_until: null,
  };
}

function makeFullResponseRow() {
  return {
    id: RESPONSE_ID,
    quote_request_id: QUOTE_ID,
    manufacturer_id: 1,
    manufacturer_name: "EverExceed",
    offered_model_name: "EX-VRLA-200",
    offered_chemistry: "VRLA",
    offered_capacity_ah: 200,
    offered_voltage: 12,
    unit_price_amount: 150,
    unit_price_currency: "USD",
    total_price_amount: 1500,
    quantity_offered: 10,
    lead_time_days: 14,
    shipping_cost_amount: null,
    shipping_cost_currency: null,
    shipping_method: null,
    warranty_years: 5,
    warranty_terms: "Standard",
    payment_terms: "Net 30",
    valid_until: null,
    conditions_text: null,
    meets_spec: 1,
    compliance_notes: null,
    battery_snapshot_json: '{"modelName":"EX-VRLA-200"}',
    status: "accepted",
    submitted_at: NOW_S - 86400,
    created_at: NOW_S - 86400,
  };
}

function createMockDb(quoteOverrides: Record<string, unknown> = {}): {
  db: D1Database;
  batch: ReturnType<typeof vi.fn>;
} {
  const firstResults: Array<unknown> = [
    makeQuoteRow(quoteOverrides),
    makeResponseRow(),
    makeFullResponseRow(),
  ];
  const batch = vi.fn().mockResolvedValue([
    { success: true, meta: { changes: 1 } },
    { success: true, meta: { changes: 1 } },
    { success: true, meta: { changes: 1 } },
  ]);
  const statement = {
    bind: () => statement,
    first: vi
      .fn()
      .mockImplementation(() => Promise.resolve(firstResults.shift() ?? null)),
    all: vi.fn(),
    run: vi.fn(),
    raw: vi.fn(),
  };
  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch,
    exec: vi.fn(),
  } as unknown as D1Database;
  return { db, batch };
}

const mockR2 = { put: vi.fn() } as unknown as R2Bucket;

beforeEach(() => {
  saveMock.mockReset();
  toBlobMock.mockReset();
  toBlobMock.mockResolvedValue(
    new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], {
      type: "application/pdf",
    }),
  );
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW_S * 1000));
});

describe("acceptQuoteResponse — the server no longer files QUOTE_RESPONSE (EBATT-672)", () => {
  it("(a) a project accept renders nothing and saves nothing", async () => {
    const { db } = createMockDb();
    const result = await acceptQuoteResponse(
      db,
      QUOTE_ID,
      RESPONSE_ID,
      USER_ID,
      mockR2,
      TENANT_ID,
    );
    expect(result.error).toBeNull();
    expect(saveMock).not.toHaveBeenCalled();
    expect(toBlobMock).not.toHaveBeenCalled();
  });

  it("(b) the result carries the RFQ's projectId and the accept timestamp", async () => {
    const { db } = createMockDb();
    const result = await acceptQuoteResponse(
      db,
      QUOTE_ID,
      RESPONSE_ID,
      USER_ID,
      mockR2,
      TENANT_ID,
    );
    expect(result.result?.projectId).toBe(PROJECT_ID);
    expect(result.result?.acceptedAt).toBe(NOW_S);
    expect(typeof result.result?.acceptedAt).toBe("number");
  });

  it("(c) an orphan RFQ returns projectId null and still saves nothing", async () => {
    const { db } = createMockDb({ project_id: null });
    const result = await acceptQuoteResponse(
      db,
      QUOTE_ID,
      RESPONSE_ID,
      USER_ID,
      mockR2,
      TENANT_ID,
    );
    expect(result.error).toBeNull();
    expect(result.result?.projectId).toBeNull();
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("(d) every pre-existing key is unchanged and exactly six keys are returned", async () => {
    const { db } = createMockDb();
    const result = await acceptQuoteResponse(
      db,
      QUOTE_ID,
      RESPONSE_ID,
      USER_ID,
      mockR2,
      TENANT_ID,
    );
    expect(result.result?.acceptedResponse.id).toBe(RESPONSE_ID);
    expect(result.result?.acceptedResponse.status).toBe("accepted");
    expect(result.result?.rejectedCount).toBe(1);
    expect(result.result?.poNumber).toBe("EB-PO-A1B2C3D4");
    expect(result.result?.quoteStatus).toBe("completed");
    expect(Object.keys(result.result ?? {}).sort()).toEqual([
      "acceptedAt",
      "acceptedResponse",
      "poNumber",
      "projectId",
      "quoteStatus",
      "rejectedCount",
    ]);
  });

  it("(e) the accept/reject/complete writes run as one batch of three statements", async () => {
    const { db, batch } = createMockDb();
    await acceptQuoteResponse(db, QUOTE_ID, RESPONSE_ID, USER_ID, mockR2, TENANT_ID);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch.mock.calls[0][0]).toHaveLength(3);
    expect(saveMock).not.toHaveBeenCalled();
    expect(toBlobMock).not.toHaveBeenCalled();
  });
});
