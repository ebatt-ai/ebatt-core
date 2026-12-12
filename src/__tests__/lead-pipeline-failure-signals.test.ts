import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Mock, MockInstance } from "vitest";
import type { LeadCaptureInput } from "../lib/lead-pipeline/schemas";
import { ListmonkError, ListmonkErrorCode } from "../lib/lead-pipeline/clients/listmonk-types";

/**
 * EBATT-591 (#1385): a failed CRM write must be loud. The ERPNext client is
 * REAL and talks to a stubbed fetch; Listmonk and the webhook are module mocks.
 * No test here reaches a real ERPNext, Listmonk, n8n or Resend endpoint.
 */
const config = vi.hoisted(() => ({
  features: { enableERPNext: true, enableListmonk: true, enableWebhook: false },
  lists: [1, 2, 3],
}));

vi.mock("../lib/lead-pipeline/clients/listmonk-client", () => ({
  createListmonkClient: vi.fn(),
}));

vi.mock("../lib/lead-pipeline/webhook/fire-webhook", () => ({
  fireWebhook: vi.fn(),
}));

vi.mock("../lib/lead-pipeline/platformConfig", () => ({
  PLATFORM_CONFIG: {
    sourceSite: "ebatt.ai",
    fromEmail: "eBatt.ai <noreply@ebatt.ai>",
    erpnextToolMap: { "ieee-485": "IEEE485" },
    features: config.features,
    webhook: { envKey: "N8N_WEBHOOK_URL", secretEnvKey: "N8N_WEBHOOK_SECRET" },
    getCalculatorLeadLists: () => config.lists,
    getContactFormLists: () => config.lists,
  },
}));

vi.mock("../lib/comms/resend", () => ({ sendResendEmail: vi.fn() }));

import { captureLeadAsync } from "../lib/lead-pipeline/capture";
import { createListmonkClient } from "../lib/lead-pipeline/clients/listmonk-client";
import { sendResendEmail } from "../lib/comms/resend";
import { fireWebhook } from "../lib/lead-pipeline/webhook/fire-webhook";

const ERP = "https://erp.test.invalid";
const EMAIL_RE = /[^\s"'@]+@[^\s"'@]+\.[a-z]{2,}/i;
const input: LeadCaptureInput = {
  email: "pii-probe@example.com",
  fullName: "Pii Probe Person",
  company: "Pii Probe Corp",
  calculatorType: "ieee-485",
  projectName: "Pii Probe Project",
  consent: true,
};
const PII = [input.email, input.fullName, "Pii Probe Corp", "Pii Probe Project"];
const listmonk = { upsertSubscriber: vi.fn() };

function spyConsole(): MockInstance<Console["error"]>[] {
  return (["error", "warn", "log"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
}
let consoleSpies: ReturnType<typeof spyConsole> = [];

type FetchStub = Mock<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>;

/** ERPNext finds no Lead for the email, then answers the insert with `insertStatus`. */
function erpnextFetch(insertStatus: number): FetchStub {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (!href.startsWith(ERP)) throw new Error(`unexpected outbound fetch: ${href}`);
    if ((init?.method ?? "GET") === "GET") {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (insertStatus === 200) {
      return new Response(JSON.stringify({ data: { name: "CRM-LEAD-0001" } }), { status: 200 });
    }
    // Frappe's server messages echo submitted values; the log line must not.
    const body = { _server_messages: `Lead ${input.email}: invalid value` };
    return new Response(JSON.stringify(body), { status: insertStatus });
  });
}

/** Everything the code under test wrote to the console, as one string. */
function consoleText(): string {
  return consoleSpies.flatMap((spy) => spy.mock.calls.flat()).map(String).join("\n");
}

/** The structured console.error lines carrying `event`. */
function events(event: string): Record<string, unknown>[] {
  return consoleSpies[0].mock.calls.flatMap(([line]) => {
    try {
      const parsed = JSON.parse(String(line)) as Record<string, unknown>;
      return parsed.event === event ? [parsed] : [];
    } catch {
      return [];
    }
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  config.features.enableERPNext = true;
  config.features.enableListmonk = true;
  config.lists = [1, 2, 3];
  process.env.ERPNEXT_URL = ERP;
  process.env.ERPNEXT_API_KEY = "test-key";
  process.env.ERPNEXT_API_SECRET = "test-secret";
  vi.mocked(createListmonkClient).mockReturnValue(listmonk as never);
  listmonk.upsertSubscriber.mockResolvedValue({ success: true, subscriberId: 7, isNew: true });
  consoleSpies = spyConsole();
});

afterEach(() => {
  vi.unstubAllGlobals();
  consoleSpies.forEach((spy) => spy.mockRestore());
  delete process.env.ERPNEXT_URL;
  delete process.env.ERPNEXT_API_KEY;
  delete process.env.ERPNEXT_API_SECRET;
});

describe("captureLeadAsync — failed ERPNext write (#1385)", () => {
  it("logs lead_capture_erpnext_failed exactly once for an HTTP 417", async () => {
    vi.stubGlobal("fetch", erpnextFetch(417));

    const result = await captureLeadAsync(input);

    expect(result.erpnext).toEqual({ success: false, error: "Validation error (HTTP 417)" });
    expect(events("lead_capture_erpnext_failed")).toEqual([
      {
        event: "lead_capture_erpnext_failed",
        status: 417,
        code: "ERPNEXT_VALIDATION_ERROR",
        sourceType: "calculator_export",
        calculatorType: "ieee-485",
      },
    ]);
  });

  it("writes no email address, name, company or project to the console", async () => {
    vi.stubGlobal("fetch", erpnextFetch(417));

    await captureLeadAsync(input);

    const text = consoleText();
    expect(text).not.toMatch(EMAIL_RE);
    for (const value of PII) expect(text).not.toContain(value);
  });

  it("logs the error class and a null status when the client cannot be built", async () => {
    delete process.env.ERPNEXT_URL;
    vi.stubGlobal("fetch", erpnextFetch(200));

    await captureLeadAsync({ ...input, sourceType: "contact_form" });

    expect(events("lead_capture_erpnext_failed")).toEqual([
      expect.objectContaining({ status: null, code: "Error", sourceType: "contact_form" }),
    ]);
  });

  it("logs nothing when ERPNext is disabled", async () => {
    config.features.enableERPNext = false;
    const fetchMock = erpnextFetch(417);
    vi.stubGlobal("fetch", fetchMock);

    const result = await captureLeadAsync(input);

    expect(result.erpnext.error).toBe("ERPNext integration disabled");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(events("lead_capture_erpnext_failed")).toHaveLength(0);
  });

  it("logs nothing when the write succeeds", async () => {
    vi.stubGlobal("fetch", erpnextFetch(200));

    const result = await captureLeadAsync(input);

    expect(result.erpnext).toEqual({ success: true, leadName: "CRM-LEAD-0001", isNew: true });
    expect(events("lead_capture_erpnext_failed")).toHaveLength(0);
  });
});

describe("captureLeadAsync — failed Listmonk write (#1385)", () => {
  it("logs lead_capture_listmonk_failed once, without the subscriber's email", async () => {
    vi.stubGlobal("fetch", erpnextFetch(200));
    listmonk.upsertSubscriber.mockRejectedValue(
      new ListmonkError(ListmonkErrorCode.VALIDATION_ERROR, `subscriber ${input.email} rejected`, 422),
    );

    const result = await captureLeadAsync(input);

    expect(result.listmonk.success).toBe(false);
    expect(events("lead_capture_listmonk_failed")).toEqual([
      {
        event: "lead_capture_listmonk_failed",
        status: 422,
        code: "LISTMONK_VALIDATION_ERROR",
        sourceType: "calculator_export",
        calculatorType: "ieee-485",
      },
    ]);
    expect(consoleText()).not.toMatch(EMAIL_RE);
  });

  it.each([
    ["disabled", () => { config.features.enableListmonk = false; }],
    ["not configured", () => { vi.mocked(createListmonkClient).mockReturnValue(null); }],
    ["without list ids", () => { config.lists = []; }],
  ])("logs nothing when Listmonk is %s", async (_label, arrange) => {
    vi.stubGlobal("fetch", erpnextFetch(200));
    arrange();

    const result = await captureLeadAsync(input);

    expect(result.listmonk.success).toBe(false);
    expect(events("lead_capture_listmonk_failed")).toHaveLength(0);
  });
});

describe("captureLeadAsync — CRM write-failure alert (#1385)", () => {
  beforeEach(() => {
    process.env.RESEND_API_KEY = "test-resend-key";
    vi.mocked(sendResendEmail).mockResolvedValue(true);
  });

  afterEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.CONTACT_ADMIN_RECIPIENT;
  });

  it("sends exactly one admin alert for an HTTP 417, and none of it reaches the console", async () => {
    vi.stubGlobal("fetch", erpnextFetch(417));

    await captureLeadAsync(input);

    expect(sendResendEmail).toHaveBeenCalledTimes(1);
    const [params] = vi.mocked(sendResendEmail).mock.calls[0];
    expect(params).toMatchObject({
      apiKey: "test-resend-key",
      to: "hello@ebatt.ai",
      subject: "CRM write failed — lead not saved to ERPNext",
    });
    expect(params.text).toContain("ERPNext error: Validation error (HTTP 417)");
    expect(params.text).toContain(`Email: ${input.email}`);
    expect(consoleText()).not.toMatch(EMAIL_RE);
  });

  it("addresses CONTACT_ADMIN_RECIPIENT when it is set", async () => {
    process.env.CONTACT_ADMIN_RECIPIENT = "ops@example.com";
    vi.stubGlobal("fetch", erpnextFetch(417));

    await captureLeadAsync(input);

    expect(vi.mocked(sendResendEmail).mock.calls[0][0].to).toBe("ops@example.com");
  });

  it("sends no alert when ERPNext is disabled", async () => {
    config.features.enableERPNext = false;
    vi.stubGlobal("fetch", erpnextFetch(417));

    await captureLeadAsync(input);

    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it("sends no alert when the write succeeds", async () => {
    vi.stubGlobal("fetch", erpnextFetch(200));

    await captureLeadAsync(input);

    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it("sends nothing, and still resolves, without RESEND_API_KEY", async () => {
    delete process.env.RESEND_API_KEY;
    vi.stubGlobal("fetch", erpnextFetch(417));

    const result = await captureLeadAsync(input);

    expect(result.erpnext.success).toBe(false);
    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it("returns the same result when the alert send rejects", async () => {
    vi.mocked(sendResendEmail).mockRejectedValue(new Error("resend down"));
    vi.stubGlobal("fetch", erpnextFetch(417));

    const result = await captureLeadAsync(input);
    await new Promise((resolve) => setTimeout(resolve, 0)); // surface any unhandled rejection

    expect(result.erpnext).toEqual({ success: false, error: "Validation error (HTTP 417)" });
  });
});

describe("captureLeadAsync — failed webhook delivery (#1425)", () => {
  beforeEach(() => {
    config.features.enableWebhook = true;
    process.env.N8N_WEBHOOK_URL = "https://n8n.test.invalid/webhook/lead";
    vi.stubGlobal("fetch", erpnextFetch(200));
  });

  afterEach(() => {
    config.features.enableWebhook = false;
    delete process.env.N8N_WEBHOOK_URL;
  });

  it("logs lead_capture_webhook_failed exactly once for a non-2xx answer", async () => {
    vi.mocked(fireWebhook).mockResolvedValue({ success: false, statusCode: 502 });

    const result = await captureLeadAsync(input);

    expect(result.webhook.success).toBe(false);
    expect(events("lead_capture_webhook_failed")).toEqual([
      {
        event: "lead_capture_webhook_failed",
        status: 502,
        code: "WEBHOOK_HTTP_ERROR",
        sourceType: "calculator_export",
        calculatorType: "ieee-485",
      },
    ]);
  });

  it("logs the error class, never the message, when the request throws", async () => {
    vi.mocked(fireWebhook).mockResolvedValue({
      success: false,
      error: `fetch failed for ${input.email} (${input.fullName})`,
      errorName: "TypeError",
    });

    await captureLeadAsync({ ...input, sourceType: "contact_form" });

    expect(events("lead_capture_webhook_failed")).toEqual([
      {
        event: "lead_capture_webhook_failed",
        status: null,
        code: "TypeError",
        sourceType: "contact_form",
        calculatorType: "ieee-485",
      },
    ]);
    const text = consoleText();
    expect(text).not.toMatch(EMAIL_RE);
    for (const value of PII) expect(text).not.toContain(value);
  });

  it("logs the error class once when fireWebhook itself rejects", async () => {
    vi.mocked(fireWebhook).mockRejectedValue(new RangeError(`bad payload ${input.email}`));

    const result = await captureLeadAsync(input);

    expect(result.webhook.success).toBe(false);
    expect(events("lead_capture_webhook_failed")).toEqual([
      expect.objectContaining({ status: null, code: "RangeError" }),
    ]);
    expect(consoleText()).not.toMatch(EMAIL_RE);
  });

  it.each([
    ["disabled", () => { config.features.enableWebhook = false; }],
    ["not configured", () => { delete process.env.N8N_WEBHOOK_URL; }],
  ])("logs nothing, and fires nothing, when the webhook is %s", async (_label, arrange) => {
    arrange();

    const result = await captureLeadAsync(input);

    expect(result.webhook.success).toBe(false);
    expect(fireWebhook).not.toHaveBeenCalled();
    expect(events("lead_capture_webhook_failed")).toHaveLength(0);
  });

  it("logs nothing when the webhook answers 2xx", async () => {
    vi.mocked(fireWebhook).mockResolvedValue({ success: true, statusCode: 200 });

    const result = await captureLeadAsync(input);

    expect(result.webhook.success).toBe(true);
    expect(events("lead_capture_webhook_failed")).toHaveLength(0);
  });
});
