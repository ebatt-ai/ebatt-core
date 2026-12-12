import { describe, it, expect, vi, beforeEach } from "vitest";

const mockCaptureLeadAsync = vi.fn().mockResolvedValue({
  erpnext: { success: true, leadName: "LEAD-001", isNew: true },
  listmonk: { success: false, error: "not configured" },
  webhook: { success: false, error: "not configured" },
});

vi.mock("@/lib/lead-pipeline/capture", () => ({
  captureLeadAsync: (...args: unknown[]) => mockCaptureLeadAsync(...args),
}));

vi.mock("@/lib/lead-pipeline/platformConfig", () => ({
  PLATFORM_CONFIG: {
    sourceSite: "ebatt.ai",
    calculatorTypes: ["ieee-485", "h2-venting"],
    erpnextToolMap: { "ieee-485": "IEEE485", "h2-venting": "H2Vent" },
    contactForm: {
      interestAreas: [
        "Battery Sizing Calculations",
        "Hydrogen Venting Analysis",
        "Custom Engineering Report",
        "White-Label Partnership",
        "Enterprise / Multi-Tenancy",
        "API Access",
        "General Inquiry",
      ],
      highIntentInterests: [
        "White-Label Partnership",
        "Enterprise / Multi-Tenancy",
      ],
    },
    features: {
      requireTurnstile: false,
      enableListmonk: true,
      enableWebhook: true,
      enableERPNext: true,
    },
    listmonk: {
      lists: {
        transactional: 11,
        leadsNew: 12,
        leadsMQL: 13,
        opportunities: 14,
        customers: 15,
        interestCalculators: 16,
        interestGeneral: 17,
        interestWhitelabel: 18,
      },
      templates: {},
    },
    webhook: { envKey: "N8N_WEBHOOK_URL", secretEnvKey: "N8N_WEBHOOK_SECRET" },
    getCalculatorLeadLists: () => [11, 12, 16],
    getContactFormLists: () => [11, 17],
    getWhitelabelLists: () => [11, 18, 13],
  },
}));

const mockUpdateSubscriberLists = vi.fn().mockResolvedValue(true);
vi.mock("@/lib/lead-pipeline/clients/listmonk-client", () => ({
  createListmonkClient: () => ({
    updateSubscriberLists: (...args: unknown[]) =>
      mockUpdateSubscriberLists(...args),
  }),
}));

const mockFetch = vi.fn().mockResolvedValue({ ok: true });
global.fetch = mockFetch;

import { POST, GET } from "@/app/api/contact/route";
import { NextRequest } from "next/server";

function makeRequest(body: unknown, ip = "1.2.3.4"): NextRequest {
  return new NextRequest("http://localhost/api/contact", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": ip,
    },
  });
}

const VALID_CONTACT = {
  name: "Test User",
  email: "test@example.com",
  company: "Acme Inc",
  interest: "Battery Sizing Calculations",
  message: "I need help with battery sizing for my project.",
};

const CRM_FAILED = {
  erpnext: { success: false, error: "x" },
  listmonk: { success: false },
  webhook: { success: false },
};

/** Parsed bodies of every fetch to the Resend emails endpoint. */
function resendBodies(): Array<Record<string, unknown>> {
  return mockFetch.mock.calls
    .filter((call) => call[0] === "https://api.resend.com/emails")
    .map((call) => JSON.parse(call[1].body as string));
}

describe("/api/contact", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should accept valid contact form and call captureLeadAsync", async () => {
    const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.1"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "test@example.com",
        fullName: "Test User",
        consent: false,
      }),
      { reportOnly: true },
    );
  });

  it("should reject missing message", async () => {
    const response = await POST(
      makeRequest({ ...VALID_CONTACT, message: "" }, "10.0.0.2"),
    );
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.success).toBe(false);
  });

  it("should reject message shorter than 10 characters", async () => {
    const response = await POST(
      makeRequest({ ...VALID_CONTACT, message: "Hi" }, "10.0.0.3"),
    );

    expect(response.status).toBe(400);
  });

  it("should reject invalid interest area", async () => {
    const response = await POST(
      makeRequest({ ...VALID_CONTACT, interest: "Rocket Science" }, "10.0.0.4"),
    );

    expect(response.status).toBe(400);
  });

  it("should rate limit after 5 requests from same IP", async () => {
    const ip = "10.0.0.5";
    for (let i = 0; i < 5; i++) {
      await POST(makeRequest(VALID_CONTACT, ip));
    }
    const response = await POST(makeRequest(VALID_CONTACT, ip));
    const data = await response.json();

    expect(response.status).toBe(429);
    expect(data.success).toBe(false);
  });

  it("should include Cache-Control header", async () => {
    const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.6"));

    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("should send admin notification via Resend", async () => {
    process.env.RESEND_API_KEY = "test-key";
    delete process.env.CONTACT_ADMIN_RECIPIENT;

    await POST(makeRequest(VALID_CONTACT, "10.0.0.7"));

    // Wait for fire-and-forget
    await new Promise((r) => setTimeout(r, 10));

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" }),
    );

    const callBody = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(callBody.to).toBe("hello@ebatt.ai");

    delete process.env.RESEND_API_KEY;
  });

  it("should send admin notification to CONTACT_ADMIN_RECIPIENT when env var is set", async () => {
    process.env.RESEND_API_KEY = "test-key";
    process.env.CONTACT_ADMIN_RECIPIENT = "ops@example.com";

    try {
      await POST(makeRequest(VALID_CONTACT, "10.0.0.30"));

      // Wait for fire-and-forget
      await new Promise((r) => setTimeout(r, 10));

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.resend.com/emails",
        expect.objectContaining({ method: "POST" }),
      );

      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(callBody.to).toBe("ops@example.com");
    } finally {
      delete process.env.RESEND_API_KEY;
      delete process.env.CONTACT_ADMIN_RECIPIENT;
    }
  });

  it("should fall back to hello@ebatt.ai when CONTACT_ADMIN_RECIPIENT is unset", async () => {
    process.env.RESEND_API_KEY = "test-key";
    delete process.env.CONTACT_ADMIN_RECIPIENT;

    try {
      await POST(makeRequest(VALID_CONTACT, "10.0.0.31"));

      // Wait for fire-and-forget
      await new Promise((r) => setTimeout(r, 10));

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.resend.com/emails",
        expect.objectContaining({ method: "POST" }),
      );

      const callBody = JSON.parse(mockFetch.mock.calls[0][1].body as string);
      expect(callBody.to).toBe("hello@ebatt.ai");
    } finally {
      delete process.env.RESEND_API_KEY;
    }
  });

  it("should return 405 for GET", async () => {
    const response = await GET();
    expect(response.status).toBe(405);
  });

  it("should pass sourceType=contact_form and leadStage=MQL for high-intent", async () => {
    const response = await POST(
      makeRequest(
        { ...VALID_CONTACT, interest: "White-Label Partnership" },
        "10.0.0.20",
      ),
    );
    const data = await response.json();

    expect(data.success).toBe(true);
    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: "contact_form",
        leadStage: "MQL",
        consent: false,
      }),
      { reportOnly: true },
    );
  });

  it("should pass leadStage=New for non-high-intent contacts", async () => {
    await POST(makeRequest(VALID_CONTACT, "10.0.0.21"));

    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: "contact_form",
        leadStage: "New",
        consent: false,
      }),
      { reportOnly: true },
    );
  });

  it("should send confirmation email to requester via Resend", async () => {
    process.env.RESEND_API_KEY = "test-key";
    delete process.env.CONTACT_ADMIN_RECIPIENT;

    try {
      await POST(makeRequest(VALID_CONTACT, "10.0.0.40"));

      // Wait for fire-and-forget
      await new Promise((r) => setTimeout(r, 10));

      const resendCalls = mockFetch.mock.calls.filter(
        (call) => call[0] === "https://api.resend.com/emails",
      );
      expect(resendCalls).toHaveLength(2);

      const bodies = resendCalls.map((call) =>
        JSON.parse(call[1].body as string),
      );
      const adminCall = bodies.find((b) => b.to === "hello@ebatt.ai");
      const requesterCall = bodies.find((b) => b.to === VALID_CONTACT.email);

      expect(adminCall).toBeDefined();
      expect(requesterCall).toBeDefined();
      expect(requesterCall.from).toBe("eBatt.ai <noreply@ebatt.ai>");
      expect(requesterCall.subject).toContain(VALID_CONTACT.interest);
      expect(requesterCall.text).toContain(VALID_CONTACT.name);
      expect(requesterCall.text).toContain(VALID_CONTACT.message);
    } finally {
      delete process.env.RESEND_API_KEY;
    }
  });

  it("should send requester confirmation to data.email not the admin recipient", async () => {
    process.env.RESEND_API_KEY = "test-key";
    process.env.CONTACT_ADMIN_RECIPIENT = "ops@example.com";

    try {
      await POST(makeRequest(VALID_CONTACT, "10.0.0.41"));

      // Wait for fire-and-forget
      await new Promise((r) => setTimeout(r, 10));

      const resendCalls = mockFetch.mock.calls.filter(
        (call) => call[0] === "https://api.resend.com/emails",
      );
      const bodies = resendCalls.map((call) =>
        JSON.parse(call[1].body as string),
      );
      const requesterCall = bodies.find((b) => b.to === VALID_CONTACT.email);

      expect(requesterCall).toBeDefined();
      expect(requesterCall.to).not.toBe("ops@example.com");
      expect(requesterCall.to).toBe(VALID_CONTACT.email);
    } finally {
      delete process.env.RESEND_API_KEY;
      delete process.env.CONTACT_ADMIN_RECIPIENT;
    }
  });

  it("should not send any emails when RESEND_API_KEY is unset", async () => {
    delete process.env.RESEND_API_KEY;

    try {
      await POST(makeRequest(VALID_CONTACT, "10.0.0.42"));

      // Wait for fire-and-forget
      await new Promise((r) => setTimeout(r, 10));

      const resendCalls = mockFetch.mock.calls.filter(
        (call) => call[0] === "https://api.resend.com/emails",
      );
      expect(resendCalls).toHaveLength(0);
    } finally {
      delete process.env.RESEND_API_KEY;
    }
  });

  it("should capture a high-intent contact without joining a marketing list", async () => {
    mockCaptureLeadAsync.mockResolvedValueOnce({
      erpnext: { success: true },
      listmonk: { success: true, subscriberId: 42 },
      webhook: { success: false },
    });

    await POST(
      makeRequest(
        { ...VALID_CONTACT, interest: "Enterprise / Multi-Tenancy" },
        "10.0.0.22",
      ),
    );

    // Wait for fire-and-forget
    await new Promise((r) => setTimeout(r, 10));

    expect(mockCaptureLeadAsync).toHaveBeenCalledWith(
      expect.objectContaining({ leadStage: "MQL", consent: false }),
      { reportOnly: true },
    );
    expect(mockUpdateSubscriberLists).not.toHaveBeenCalled();
  });

  describe("durable-record rule (Decision 23)", () => {
    it("should return 502 and send no confirmation when CRM write and admin email both fail", async () => {
      process.env.RESEND_API_KEY = "test-key";
      mockCaptureLeadAsync.mockResolvedValueOnce(CRM_FAILED);
      mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });

      try {
        const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.50"));
        const data = await response.json();

        expect(response.status).toBe(502);
        expect(data.success).toBe(false);
        expect(data.error).toContain("contact@ebatt.ai");

        await new Promise((r) => setTimeout(r, 10));
        const bodies = resendBodies();
        expect(bodies).toHaveLength(1);
        expect(bodies.some((b) => b.to === VALID_CONTACT.email)).toBe(false);
      } finally {
        delete process.env.RESEND_API_KEY;
      }
    });

    it("should return 200 when the CRM write fails but the admin email is accepted", async () => {
      process.env.RESEND_API_KEY = "test-key";
      mockCaptureLeadAsync.mockResolvedValueOnce(CRM_FAILED);

      try {
        const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.51"));
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.success).toBe(true);
      } finally {
        delete process.env.RESEND_API_KEY;
      }
    });

    it("should return 200 and log a PII-free warning when only the admin email fails", async () => {
      process.env.RESEND_API_KEY = "test-key";
      mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      try {
        const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.52"));

        expect(response.status).toBe(200);
        expect(
          warn.mock.calls.some((call) => String(call[0]).includes("contact_admin_email_failed")),
        ).toBe(true);
        for (const call of warn.mock.calls) {
          const serialized = JSON.stringify(call);
          expect(serialized).not.toContain(VALID_CONTACT.email);
          expect(serialized).not.toContain("@");
        }
      } finally {
        warn.mockRestore();
        delete process.env.RESEND_API_KEY;
      }
    });

    it("should return 200 when the CRM write succeeds and RESEND_API_KEY is unset", async () => {
      delete process.env.RESEND_API_KEY;

      const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.53"));

      expect(response.status).toBe(200);
      expect(resendBodies()).toHaveLength(0);
    });

    it("should return 502 when the CRM write fails and RESEND_API_KEY is unset", async () => {
      delete process.env.RESEND_API_KEY;
      mockCaptureLeadAsync.mockResolvedValueOnce(CRM_FAILED);

      const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.54"));
      const data = await response.json();

      expect(response.status).toBe(502);
      expect(data.success).toBe(false);
    });

    it("should await the admin send so a delayed Resend success still yields 200", async () => {
      process.env.RESEND_API_KEY = "test-key";
      mockCaptureLeadAsync.mockResolvedValueOnce(CRM_FAILED);
      mockFetch.mockImplementationOnce(
        () => new Promise((r) => setTimeout(() => r({ ok: true }), 50)),
      );

      try {
        const response = await POST(makeRequest(VALID_CONTACT, "10.0.0.55"));
        const data = await response.json();

        expect(response.status).toBe(200);
        expect(data.success).toBe(true);
      } finally {
        delete process.env.RESEND_API_KEY;
      }
    });
  });
});
