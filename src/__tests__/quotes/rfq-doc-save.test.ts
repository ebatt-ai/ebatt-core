/**
 * EBATT-224 Sprint 2 — RFQ post-hook tests (FR-quote-3), reworked by EBATT-672 Sprint 1.
 *
 * EBATT-672 moved the QUOTE_RFQ render and save out of submitQuoteRequest into the browser
 * (`src/components/quotes/fileRfqDocument.ts`). These tests pin the removal: a submit never calls
 * `saveGeneratedDocument` and never renders a PDF, and the result shape is unchanged. The
 * `@react-pdf/renderer` and `doc-register/save` mocks stay so the assertions have something to spy
 * on if the server path were reintroduced. Mocks matching to a no-op match list so the matcher's
 * manufacturer table queries don't need to be staged.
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
  // Re-exports used at module-eval time by RFQRequestPDF.tsx import chain.
  Document: () => null,
  Page: () => null,
  View: () => null,
  Text: () => null,
  StyleSheet: { create: (s: unknown) => s },
}));

vi.mock("@/lib/quotes/matching", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/quotes/matching")>()),
  matchManufacturersForQuote: vi
    .fn()
    .mockResolvedValue({ matches: [], totalActive: 0 }),
}));

import { submitQuoteRequest } from "@/lib/quotes/queries";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

const TENANT_ID = "ebatt";
const USER_ID = "user-rfq-1";
const QUOTE_ID = "quote-rfq-uuid-0001";
const PROJECT_ID = "proj-rfq-001";

function makeQuoteRow(overrides: Record<string, unknown> = {}) {
  return {
    id: QUOTE_ID,
    user_id: USER_ID,
    title: "48V VRLA Telecom Bank",
    source_type: "ieee485_calculator",
    source_data_json: null,
    chemistry: "VRLA",
    system_voltage: 48,
    min_capacity_ah: 200,
    quantity: 10,
    cells_per_string: 24,
    application_type: "telecom",
    delivery_region: "north_america",
    delivery_country: "US",
    delivery_city: "Dallas",
    required_by_date: "2026-06-01",
    urgency: "standard",
    requirements_text: null,
    design_constraints_json: null,
    status: "draft",
    sent_at: null,
    expires_at: null,
    response_count: 0,
    accepted_response_id: null,
    accepted_at: null,
    created_at: 1709827200,
    updated_at: 1709827200,
    project_id: PROJECT_ID,
    ...overrides,
  };
}

function createMockDb(quoteRow: Record<string, unknown> | null): D1Database {
  // submitQuoteRequest issues two SELECT calls (initial + post-update). Both
  // return the same row; the second has status='submitted'.
  const submittedRow =
    quoteRow !== null ? { ...quoteRow, status: "submitted", sent_at: 1709827200 } : null;
  const firstResults: Array<unknown> = [quoteRow, submittedRow];
  const statement = {
    bind: () => statement,
    first: vi.fn().mockImplementation(() => Promise.resolve(firstResults.shift() ?? null)),
    all: vi.fn(),
    run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } }),
    raw: vi.fn(),
  };
  return {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  } as unknown as D1Database;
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
  saveMock.mockResolvedValue({
    docRegisterId: "dr-rfq-001",
    docVersionId: "dv-rfq-001",
    revisionLetter: "A",
    docNumber: "PRJ-X-QUOTE_RFQ-001",
    sha256: "a".repeat(64),
    createdAt: "2026-05-04T00:00:00Z",
  });
});

describe("submitQuoteRequest — no QUOTE_RFQ render or save on the server (EBATT-672)", () => {
  it("(a) never calls saveGeneratedDocument nor the PDF renderer when project_id is set", async () => {
    const db = createMockDb(makeQuoteRow());
    const result = await submitQuoteRequest(db, QUOTE_ID, USER_ID, mockR2, TENANT_ID);
    expect(result.error).toBeNull();
    expect(saveMock).not.toHaveBeenCalled();
    expect(toBlobMock).not.toHaveBeenCalled();
  });

  it("(b) returns the unchanged result shape for a quote with a project", async () => {
    const db = createMockDb(makeQuoteRow());
    const result = await submitQuoteRequest(db, QUOTE_ID, USER_ID, mockR2, TENANT_ID);
    expect(result.error).toBeNull();
    expect(result.result?.quote.id).toBe(QUOTE_ID);
    expect(result.result?.quote.projectId).toBe(PROJECT_ID);
    expect(result.result?.quote.status).toBe("submitted");
    expect(result.result?.matchResults).toBeDefined();
    expect(result.result?.routing).toBeDefined();
  });

  it("(c) returns the unchanged result shape for an orphan quote (project_id null)", async () => {
    const db = createMockDb(makeQuoteRow({ project_id: null }));
    const result = await submitQuoteRequest(db, QUOTE_ID, USER_ID, mockR2, TENANT_ID);
    expect(result.error).toBeNull();
    expect(result.result?.quote.id).toBe(QUOTE_ID);
    expect(result.result?.quote.projectId).toBeNull();
    expect(result.result?.quote.status).toBe("submitted");
    expect(saveMock).not.toHaveBeenCalled();
    expect(toBlobMock).not.toHaveBeenCalled();
  });

  it("(g) advances the linked project to stage 7 and writes no stage status (EBATT-545)", async () => {
    // Richer mock: captures every prepared SQL + its binds, and returns a
    // project_contexts row for applyStageProgress's SELECT (the 3rd .first()).
    const calls: Array<{ sql: string; binds: unknown[] }> = [];
    const quoteRow = makeQuoteRow(); // project_id = PROJECT_ID
    const submittedRow = { ...quoteRow, status: "submitted", sent_at: 1709827200 };
    const firsts: unknown[] = [
      quoteRow, // initial quote SELECT
      submittedRow, // post-update quote SELECT
      { id: PROJECT_ID }, // applyStageProgress pre-read (row exists)
    ];
    const db = {
      prepare: vi.fn((sql: string) => {
        const stmt = {
          bind: (...binds: unknown[]) => {
            calls.push({ sql, binds });
            return stmt;
          },
          first: vi
            .fn()
            .mockImplementation(() => Promise.resolve(firsts.shift() ?? null)),
          all: vi.fn().mockResolvedValue({ results: [] }),
          run: vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } }),
          raw: vi.fn(),
        };
        return stmt;
      }),
      dump: vi.fn(),
      batch: vi.fn(),
      exec: vi.fn(),
    } as unknown as D1Database;

    const result = await submitQuoteRequest(db, QUOTE_ID, USER_ID, mockR2, TENANT_ID);
    expect(result.error).toBeNull();

    // applyStageProgress emits: UPDATE project_contexts SET stage = MAX(stage, ?),
    // updated_at = datetime('now') WHERE id = ? AND user_id = ?
    const upd = calls.find(
      (c) =>
        c.sql.includes("UPDATE project_contexts") &&
        c.sql.includes("MAX(stage, ?)"),
    );
    expect(upd).toBeTruthy();
    // targetStage 7 is bound into MAX(stage, ?).
    expect(upd!.binds).toContain(7);
    // EBATT-545 (D5): no stage status is written; stage 7 is derived from sent_at.
    expect(upd!.sql).not.toContain("stage_statuses_json");
    expect(upd!.binds.some((b) => typeof b === "string" && b.includes('"7"'))).toBe(false);
  });
});
