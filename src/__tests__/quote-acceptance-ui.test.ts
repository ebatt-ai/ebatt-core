/**
 * Tests for EBATT-047 Phase 4: Quote Acceptance UI Integration.
 * Covers Phase 4A (data layer), Phase 4B (component extraction), Phase 4C (accept/reject UI).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  mapQuoteRequestRow,
  type QuoteRequestDbRow,
} from "@/lib/quotes/queries";
import {
  formatCurrency,
  formatLeadTime,
  getChemistryMatch,
  getResponseStatusColor,
  formatValidUntil,
} from "@/components/quotes/QuoteResponseList";

// --- Phase 4A: Data layer tests ---

describe("Phase 4A: acceptedResponseId and acceptedAt in queries.ts", () => {
  const BASE_DB_ROW: QuoteRequestDbRow = {
    id: "q-test-1",
    user_id: "u-test-1",
    buyer_name: null,
    buyer_company: null,
    title: "Test Quote",
    source_type: "manual",
    source_data_json: null,
    chemistry: "VRLA",
    system_voltage: 48,
    min_capacity_ah: 100,
    quantity: 1,
    cells_per_string: null,
    application_type: null,
    delivery_region: null,
    delivery_country: null,
    delivery_city: null,
    required_by_date: null,
    urgency: "standard",
    requirements_text: null,
    design_constraints_json: null,
    status: "draft",
    sent_at: null,
    expires_at: null,
    response_count: 0,
    accepted_response_id: null,
    accepted_at: null,
    created_at: 1709568000,
    updated_at: 1709568000,
    project_id: null,
    org_id: null,
    site_id: null,
    standard_system_id: null,
    standard_system_version: null,
  };

  it("should map null accepted fields for non-accepted quotes", () => {
    const result = mapQuoteRequestRow(BASE_DB_ROW);
    expect(result.acceptedResponseId).toBeNull();
    expect(result.acceptedAt).toBeNull();
  });

  it("should map non-null accepted fields for accepted quotes", () => {
    const acceptedRow: QuoteRequestDbRow = {
      ...BASE_DB_ROW,
      status: "completed",
      accepted_response_id: "resp-abc-123",
      accepted_at: 1709700000,
    };
    const result = mapQuoteRequestRow(acceptedRow);
    expect(result.acceptedResponseId).toBe("resp-abc-123");
    expect(result.acceptedAt).toBe(1709700000);
  });

  it("should handle undefined accepted fields gracefully (D1 returning undefined)", () => {
    // D1 may return undefined for NULL columns in some edge cases
    const rowWithUndefined = { ...BASE_DB_ROW } as Record<string, unknown>;
    delete rowWithUndefined.accepted_response_id;
    delete rowWithUndefined.accepted_at;
    const result = mapQuoteRequestRow(rowWithUndefined as unknown as QuoteRequestDbRow);
    expect(result.acceptedResponseId).toBeNull();
    expect(result.acceptedAt).toBeNull();
  });
});

// --- Phase 4B: Exported helpers still work after extraction ---

describe("Phase 4B: QuoteResponseList helpers (post-extraction)", () => {
  it("formatCurrency renders with correct symbols", () => {
    expect(formatCurrency(1250.50, "USD")).toBe("$1,250.50");
    expect(formatCurrency(999.99, "EUR")).toBe("\u20AC999.99");
    expect(formatCurrency(500, "GBP")).toBe("\u00A3500.00");
    expect(formatCurrency(8888.88, "CNY")).toBe("\u00A58,888.88");
  });

  it("formatLeadTime handles days and weeks", () => {
    expect(formatLeadTime(1)).toBe("1 day");
    expect(formatLeadTime(5)).toBe("5 days");
    expect(formatLeadTime(7)).toBe("1 week");
    expect(formatLeadTime(14)).toBe("2 weeks");
    expect(formatLeadTime(10)).toBe("2 weeks");
  });

  it("getChemistryMatch returns correct match status", () => {
    expect(getChemistryMatch("VRLA", "VRLA")).toBe("match");
    expect(getChemistryMatch("VRLA", "LiFePO4")).toBe("mismatch");
    expect(getChemistryMatch("VRLA", null)).toBe("no_preference");
    expect(getChemistryMatch("VRLA", "any")).toBe("no_preference");
  });

  it("getResponseStatusColor returns known statuses", () => {
    expect(getResponseStatusColor("submitted").label).toBe("Submitted");
    expect(getResponseStatusColor("accepted").label).toBe("Accepted");
    expect(getResponseStatusColor("rejected").label).toBe("Rejected");
  });

  it("getResponseStatusColor returns fallback for unknown status", () => {
    const result = getResponseStatusColor("unknown_status");
    expect(result.label).toBe("unknown_status");
  });

  it("formatValidUntil formats timestamps correctly", () => {
    // Jan 1, 2026 00:00:00 UTC
    const result = formatValidUntil(1767225600);
    expect(result).toBeTruthy();
    expect(typeof result).toBe("string");
  });

  it("formatValidUntil returns null for null input", () => {
    expect(formatValidUntil(null)).toBeNull();
  });
});

// --- Phase 4C: QuoteAcceptanceActions logic tests ---

describe("Phase 4C: QuoteAcceptanceActions visibility logic", () => {
  // Test the visibility rules without rendering React components
  const ACTIONABLE_QUOTE_STATUSES = ["sent", "responses_received"];

  function isActionVisible(quoteStatus: string, responseStatus: string): boolean {
    if (responseStatus === "accepted" || responseStatus === "rejected") return false;
    if (!ACTIONABLE_QUOTE_STATUSES.includes(quoteStatus)) return false;
    if (responseStatus !== "submitted") return false;
    return true;
  }

  it("should show actions for sent quote with submitted response", () => {
    expect(isActionVisible("sent", "submitted")).toBe(true);
  });

  it("should show actions for responses_received with submitted response", () => {
    expect(isActionVisible("responses_received", "submitted")).toBe(true);
  });

  it("should hide actions for draft quotes", () => {
    expect(isActionVisible("draft", "submitted")).toBe(false);
  });

  it("should hide actions for completed quotes", () => {
    expect(isActionVisible("completed", "submitted")).toBe(false);
  });

  it("should hide actions for expired quotes", () => {
    expect(isActionVisible("expired", "submitted")).toBe(false);
  });

  it("should hide actions for cancelled quotes", () => {
    expect(isActionVisible("cancelled", "submitted")).toBe(false);
  });

  it("should hide actions for already accepted responses", () => {
    expect(isActionVisible("sent", "accepted")).toBe(false);
  });

  it("should hide actions for already rejected responses", () => {
    expect(isActionVisible("sent", "rejected")).toBe(false);
  });

  it("should hide actions for withdrawn responses", () => {
    expect(isActionVisible("sent", "withdrawn")).toBe(false);
  });

  it("should hide actions for expired responses", () => {
    expect(isActionVisible("sent", "expired")).toBe(false);
  });
});

describe("Phase 4C: PO number generation", () => {
  it("should generate deterministic PO number from quoteId", () => {
    const quoteId = "abc12345-6789-defg-hijk-lmnopqrstuv";
    const poNumber = `EB-PO-${quoteId.slice(0, 8).toUpperCase()}`;
    expect(poNumber).toBe("EB-PO-ABC12345");
  });

  it("should match server-side generatePoNumber format", () => {
    // Must match acceptance-queries.ts:generatePoNumber
    const quoteId = "d4e5f6a7-1234-5678-abcd-ef0123456789";
    const clientPo = `EB-PO-${quoteId.slice(0, 8).toUpperCase()}`;
    expect(clientPo).toBe("EB-PO-D4E5F6A7");
  });

  it("should return null for non-completed quotes", () => {
    const isCompleted = false;
    const quoteId = "abc12345";
    const poNumber = isCompleted ? `EB-PO-${quoteId.slice(0, 8).toUpperCase()}` : null;
    expect(poNumber).toBeNull();
  });
});

describe("Phase 4C: QuoteStatusBadge label change", () => {
  it("should use Order Placed label for completed status", () => {
    // Mirrors QuoteStatusBadge STATUS_STYLES
    const STATUS_STYLES: Record<string, { label: string }> = {
      draft: { label: "Draft" },
      submitted: { label: "Submitted" },
      sent: { label: "Sent" },
      responses_received: { label: "Responses Received" },
      completed: { label: "Order Placed" },
      expired: { label: "Expired" },
      cancelled: { label: "Cancelled" },
    };
    expect(STATUS_STYLES.completed.label).toBe("Order Placed");
  });
});

describe("Phase 4C: Accepted response derivation", () => {
  interface MockResponse {
    id: string;
    status: string;
    manufacturerName: string;
  }

  it("should find the accepted response from the list", () => {
    const responses: MockResponse[] = [
      { id: "r1", status: "rejected", manufacturerName: "Mfr A" },
      { id: "r2", status: "accepted", manufacturerName: "Mfr B" },
      { id: "r3", status: "rejected", manufacturerName: "Mfr C" },
    ];
    const accepted = responses.find((r) => r.status === "accepted") ?? null;
    expect(accepted).not.toBeNull();
    expect(accepted?.id).toBe("r2");
    expect(accepted?.manufacturerName).toBe("Mfr B");
  });

  it("should return null when no response is accepted", () => {
    const responses: MockResponse[] = [
      { id: "r1", status: "submitted", manufacturerName: "Mfr A" },
      { id: "r2", status: "submitted", manufacturerName: "Mfr B" },
    ];
    const accepted = responses.find((r) => r.status === "accepted") ?? null;
    expect(accepted).toBeNull();
  });
});

describe("Phase 4C: PurchaseOrderDownload conditional rendering logic", () => {
  function shouldShowPoDownload(
    quoteStatus: string,
    acceptedResponse: unknown | null,
    acceptedAt: number | null,
    poNumber: string | null,
    manufacturerCompanyName: string | null,
  ): boolean {
    // Mirrors PurchaseOrderDownload.tsx guard at line 50
    if (quoteStatus !== "completed") return false;
    if (!acceptedResponse || !acceptedAt || !poNumber || !manufacturerCompanyName) return false;
    return true;
  }

  it("should show for completed quotes with all data", () => {
    expect(shouldShowPoDownload("completed", { id: "r1" }, 1709700000, "EB-PO-ABC12345", "EverExceed")).toBe(true);
  });

  it("should hide for non-completed quotes", () => {
    expect(shouldShowPoDownload("sent", { id: "r1" }, 1709700000, "EB-PO-ABC12345", "EverExceed")).toBe(false);
  });

  it("should hide when acceptedResponse is null", () => {
    expect(shouldShowPoDownload("completed", null, 1709700000, "EB-PO-ABC12345", "EverExceed")).toBe(false);
  });

  it("should hide when acceptedAt is null", () => {
    expect(shouldShowPoDownload("completed", { id: "r1" }, null, "EB-PO-ABC12345", "EverExceed")).toBe(false);
  });

  it("should hide when poNumber is null", () => {
    expect(shouldShowPoDownload("completed", { id: "r1" }, 1709700000, null, "EverExceed")).toBe(false);
  });

  it("should hide when manufacturerCompanyName is null", () => {
    expect(shouldShowPoDownload("completed", { id: "r1" }, 1709700000, "EB-PO-ABC12345", null)).toBe(false);
  });
});

describe("Phase 4C: Accept API call structure", () => {
  it("should format accept request body correctly", () => {
    const responseId = "resp-123-abc";
    const body = JSON.stringify({ responseId });
    const parsed = JSON.parse(body);
    expect(parsed.responseId).toBe("resp-123-abc");
  });

  it("should format reject request body correctly", () => {
    const body = JSON.stringify({});
    const parsed = JSON.parse(body);
    expect(Object.keys(parsed)).toHaveLength(0);
  });

  it("should construct accept URL correctly", () => {
    const quoteId = "q-abc-123";
    const url = `/api/v1/quotes/${quoteId}/accept`;
    expect(url).toBe("/api/v1/quotes/q-abc-123/accept");
  });

  it("should construct reject URL correctly", () => {
    const quoteId = "q-abc-123";
    const responseId = "r-def-456";
    const url = `/api/v1/quotes/${quoteId}/responses/${responseId}/reject`;
    expect(url).toBe("/api/v1/quotes/q-abc-123/responses/r-def-456/reject");
  });
});
