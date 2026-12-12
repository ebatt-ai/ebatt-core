import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { LeadCaptureInput } from "../lib/lead-pipeline/schemas";

// Mock all external dependencies
vi.mock("../lib/erpnext/lead-client", () => ({
  createERPNextLeadClient: vi.fn(),
}));

vi.mock("../lib/lead-pipeline/clients/listmonk-client", () => ({
  createListmonkClient: vi.fn(),
}));

vi.mock("../lib/lead-pipeline/webhook/fire-webhook", () => ({
  fireWebhook: vi.fn(),
}));

// Mock platformConfig so list IDs are non-zero in tests
vi.mock("../lib/lead-pipeline/platformConfig", () => ({
  PLATFORM_CONFIG: {
    sourceSite: "ebatt.ai",
    erpnextToolMap: {
      "ieee-485": "IEEE485",
      "h2-venting": "H2Vent",
    },
    features: {
      enableERPNext: true,
      enableListmonk: true,
      enableWebhook: true,
    },
    webhook: {
      envKey: "N8N_WEBHOOK_URL",
      secretEnvKey: "N8N_WEBHOOK_SECRET",
    },
    getCalculatorLeadLists: () => [1, 2, 3],
    getContactFormLists: () => [1, 4],
    getWhitelabelLists: () => [1, 5, 6],
    getReportOnlyLists: () => [1],
  },
}));

import { captureLeadAsync } from "../lib/lead-pipeline/capture";
import { createERPNextLeadClient } from "../lib/erpnext/lead-client";
import { createListmonkClient } from "../lib/lead-pipeline/clients/listmonk-client";
import { fireWebhook } from "../lib/lead-pipeline/webhook/fire-webhook";

const mockInput: LeadCaptureInput = {
  email: "test@example.com",
  fullName: "Test User",
  company: "Test Corp",
  calculatorType: "ieee-485",
  projectName: "Test Project",
  consent: true,
};

describe("captureLeadAsync", () => {
  const mockERPNextClient = {
    upsertLead: vi.fn(),
  };

  const mockListmonkClient = {
    upsertSubscriber: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();

    process.env.N8N_WEBHOOK_URL = "https://n8n.example.com/webhook/test";
    process.env.N8N_WEBHOOK_SECRET = "test-secret";

    (createERPNextLeadClient as ReturnType<typeof vi.fn>).mockReturnValue(
      mockERPNextClient,
    );
    (createListmonkClient as ReturnType<typeof vi.fn>).mockReturnValue(
      mockListmonkClient,
    );
  });

  afterEach(() => {
    delete process.env.N8N_WEBHOOK_URL;
    delete process.env.N8N_WEBHOOK_SECRET;
  });

  it("should succeed when all integrations succeed", async () => {
    mockERPNextClient.upsertLead.mockResolvedValue({
      lead: { name: "LEAD-001" },
      isNew: true,
    });
    mockListmonkClient.upsertSubscriber.mockResolvedValue({
      success: true,
      subscriberId: 42,
      isNew: true,
    });
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      statusCode: 200,
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.erpnext.success).toBe(true);
    expect(result.erpnext.leadName).toBe("LEAD-001");
    expect(result.erpnext.isNew).toBe(true);
    expect(result.listmonk.success).toBe(true);
    expect(result.listmonk.subscriberId).toBe(42);
    expect(result.webhook.success).toBe(true);
  });

  it("should handle ERPNext failure gracefully", async () => {
    mockERPNextClient.upsertLead.mockRejectedValue(
      new Error("ERPNext unavailable"),
    );
    mockListmonkClient.upsertSubscriber.mockResolvedValue({
      success: true,
      subscriberId: 42,
    });
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.erpnext.success).toBe(false);
    expect(result.erpnext.error).toContain("ERPNext unavailable");
    expect(result.listmonk.success).toBe(true);
    expect(result.webhook.success).toBe(true);
  });

  it("should handle Listmonk failure gracefully", async () => {
    mockERPNextClient.upsertLead.mockResolvedValue({
      lead: { name: "LEAD-001" },
      isNew: true,
    });
    mockListmonkClient.upsertSubscriber.mockRejectedValue(
      new Error("Listmonk down"),
    );
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.erpnext.success).toBe(true);
    expect(result.listmonk.success).toBe(false);
    expect(result.listmonk.error).toContain("Listmonk down");
    expect(result.webhook.success).toBe(true);
  });

  it("should handle webhook failure gracefully", async () => {
    mockERPNextClient.upsertLead.mockResolvedValue({
      lead: { name: "LEAD-001" },
      isNew: true,
    });
    mockListmonkClient.upsertSubscriber.mockResolvedValue({
      success: true,
      subscriberId: 42,
    });
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: "Connection refused",
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.erpnext.success).toBe(true);
    expect(result.listmonk.success).toBe(true);
    expect(result.webhook.success).toBe(false);
  });

  it("should handle ALL integrations failing without throwing", async () => {
    mockERPNextClient.upsertLead.mockRejectedValue(
      new Error("ERPNext down"),
    );
    mockListmonkClient.upsertSubscriber.mockRejectedValue(
      new Error("Listmonk down"),
    );
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: false,
      error: "Webhook down",
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.erpnext.success).toBe(false);
    expect(result.listmonk.success).toBe(false);
    expect(result.webhook.success).toBe(false);
  });

  it("should return Listmonk error when client not configured", async () => {
    (createListmonkClient as ReturnType<typeof vi.fn>).mockReturnValue(null);
    mockERPNextClient.upsertLead.mockResolvedValue({
      lead: { name: "LEAD-001" },
      isNew: true,
    });
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.listmonk.success).toBe(false);
    expect(result.listmonk.error).toContain("not configured");
  });

  it("should return webhook error when URL not configured", async () => {
    delete process.env.N8N_WEBHOOK_URL;
    mockERPNextClient.upsertLead.mockResolvedValue({
      lead: { name: "LEAD-001" },
      isNew: true,
    });
    mockListmonkClient.upsertSubscriber.mockResolvedValue({
      success: true,
      subscriberId: 42,
    });

    const result = await captureLeadAsync(mockInput);

    expect(result.webhook.success).toBe(false);
    expect(result.webhook.error).toContain("not configured");
  });

  it("should pass correct ERPNext data with source_site=ebatt.ai", async () => {
    mockERPNextClient.upsertLead.mockResolvedValue({
      lead: { name: "LEAD-001" },
      isNew: true,
    });
    mockListmonkClient.upsertSubscriber.mockResolvedValue({
      success: true,
      subscriberId: 42,
    });
    (fireWebhook as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
    });

    await captureLeadAsync(mockInput);

    expect(mockERPNextClient.upsertLead).toHaveBeenCalledWith(
      "test@example.com",
      expect.objectContaining({
        lead_name: "Test User",
        email_id: "test@example.com",
        source_site: "ebatt.ai",
        source_type: "calculator_export",
        tool_used: "IEEE485",
        lead_stage: "New",
      }),
      expect.objectContaining({
        source_site: "ebatt.ai",
        tool_used: "IEEE485",
      }),
    );
  });
});

describe("captureLeadAsync — reportOnly (EBATT-BUGFIX-240)", () => {
  const mockERPNextClient = { upsertLead: vi.fn() };
  const mockListmonkClient = { upsertSubscriber: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.N8N_WEBHOOK_URL = "https://n8n.example.com/webhook/test";
    vi.mocked(createERPNextLeadClient).mockReturnValue(mockERPNextClient as never);
    vi.mocked(createListmonkClient).mockReturnValue(mockListmonkClient as never);
    mockERPNextClient.upsertLead.mockResolvedValue({ lead: { name: "LEAD-001" }, isNew: true });
    mockListmonkClient.upsertSubscriber.mockResolvedValue({ success: true, subscriberId: 42 });
    vi.mocked(fireWebhook).mockResolvedValue({ success: true, statusCode: 200 });
  });

  afterEach(() => {
    delete process.env.N8N_WEBHOOK_URL;
  });

  it("should store and forward no marketing opt-in for a report-only lead that ticked consent", async () => {
    await captureLeadAsync({ ...mockInput, consent: true }, { reportOnly: true });

    expect(mockERPNextClient.upsertLead.mock.calls[0][1]).toMatchObject({
      consent_marketing: 0,
      consent_timestamp: undefined,
    });
    expect(mockListmonkClient.upsertSubscriber.mock.calls[0][2]).toEqual([1]);
    expect(vi.mocked(fireWebhook).mock.calls[0][1]).toMatchObject({ consent_marketing: false });
  });

  it("should route a non-consenting capture to the report-only list (EBATT-BUGFIX-2687)", async () => {
    await captureLeadAsync({ ...mockInput, consent: false });

    expect(mockERPNextClient.upsertLead.mock.calls[0][1]).toMatchObject({
      consent_marketing: 0,
      consent_timestamp: undefined,
    });
    expect(mockListmonkClient.upsertSubscriber.mock.calls[0][2]).toEqual([1]);
    expect(vi.mocked(fireWebhook).mock.calls[0][1]).toMatchObject({
      consent_marketing: false,
    });
  });

  it("should keep the marketing opt-in and calculator lists for a caller that passes no options", async () => {
    await captureLeadAsync({ ...mockInput, consent: true });

    expect(mockERPNextClient.upsertLead.mock.calls[0][1]).toMatchObject({
      consent_marketing: 1,
      consent_timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
    });
    expect(mockListmonkClient.upsertSubscriber.mock.calls[0][2]).toEqual([1, 2, 3]);
    expect(vi.mocked(fireWebhook).mock.calls[0][1]).toMatchObject({ consent_marketing: true });
  });
});
