import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { MockInstance } from "vitest";
import type { LeadCaptureInput } from "@/lib/lead-pipeline/schemas";

/**
 * EBATT-FRAPPE-CRM Sprint 2: on LEAD_CRM_TARGET=frappe-crm, captureLeadAsync writes a
 * CRM Lead + one timeline comment instead of an ERPNext Lead. The CRM client factory
 * is mocked (real crmDatetime/splitFullName); the ERPNext client, Listmonk, the
 * webhook and Resend are module mocks. No test reaches a real endpoint.
 */
vi.mock("@/lib/frappe-crm/crm-lead-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/frappe-crm/crm-lead-client")>()),
  createFrappeCrmLeadClient: vi.fn(),
}));
vi.mock("@/lib/erpnext/lead-client", () => ({ createERPNextLeadClient: vi.fn() }));
vi.mock("@/lib/lead-pipeline/clients/listmonk-client", () => ({ createListmonkClient: vi.fn() }));
vi.mock("@/lib/lead-pipeline/webhook/fire-webhook", () => ({ fireWebhook: vi.fn() }));
vi.mock("@/lib/comms/resend", () => ({ sendResendEmail: vi.fn() }));

import { captureLeadAsync } from "@/lib/lead-pipeline/capture";
import { crmFailureSubject } from "@/lib/lead-pipeline/crm-alert";
import { createFrappeCrmLeadClient } from "@/lib/frappe-crm/crm-lead-client";
import { createERPNextLeadClient } from "@/lib/erpnext/lead-client";
import { createListmonkClient } from "@/lib/lead-pipeline/clients/listmonk-client";
import { sendResendEmail } from "@/lib/comms/resend";
import { ERPNextError } from "@/lib/erpnext/client";
import { ERPNextErrorCode } from "@/lib/erpnext/types";

const CRM_SUBJECT = "CRM write failed — lead not saved to the CRM (crm.ethospower.ai)";
const input: LeadCaptureInput = {
  email: "ada.probe@example.com",
  fullName: "Ada King Lovelace",
  company: "Analytical Engines Ltd",
  calculatorType: "ieee-485",
  projectName: "Substation 7",
  consent: true,
};
const crm = { upsertLead: vi.fn(), addComment: vi.fn() };
let errorSpy: MockInstance<Console["error"]>;

/** The structured console.error lines carrying `event`. */
function events(event: string): Record<string, unknown>[] {
  return errorSpy.mock.calls.flatMap(([line]) => {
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
  process.env.LEAD_CRM_TARGET = "frappe-crm";
  process.env.RESEND_API_KEY = "test-resend-key";
  vi.mocked(createFrappeCrmLeadClient).mockReturnValue(crm as never);
  vi.mocked(createListmonkClient).mockReturnValue(null);
  vi.mocked(sendResendEmail).mockResolvedValue(true);
  crm.upsertLead.mockResolvedValue({ lead: { name: "CRM-LEAD-2026-00042" }, isNew: true });
  crm.addComment.mockResolvedValue(undefined);
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.LEAD_CRM_TARGET;
  delete process.env.RESEND_API_KEY;
  vi.restoreAllMocks();
});

describe("captureLeadAsync on the Frappe CRM target (EBATT-FRAPPE-CRM)", () => {
  it("should upsert a CRM Lead and never build the ERPNext client when the target is frappe-crm", async () => {
    await captureLeadAsync(input);

    expect(createERPNextLeadClient).not.toHaveBeenCalled();
    expect(crm.upsertLead).toHaveBeenCalledTimes(1);
    const [email, createData, updateData] = crm.upsertLead.mock.calls[0];
    expect(email).toBe(input.email);
    expect(createData).toEqual({
      first_name: "Ada",
      last_name: "King Lovelace",
      email: input.email,
      organization: "Analytical Engines Ltd",
      source: "Website",
      status: "New",
      business_unit: "ebatt",
      last_engagement_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
    });
    expect(updateData).toEqual({ last_engagement_at: createData.last_engagement_at });
  });

  it("should report erpnext success with the CRM lead name and isNew", async () => {
    crm.upsertLead.mockResolvedValue({ lead: { name: "CRM-LEAD-2026-00007" }, isNew: false });

    const result = await captureLeadAsync(input);

    expect(result.erpnext).toEqual({ success: true, leadName: "CRM-LEAD-2026-00007", isNew: false });
    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it("should add one escaped comment with the form, mapped tool, lead stage and consent time", async () => {
    await captureLeadAsync({
      ...input,
      company: "<script>x</script>",
      projectName: "<script>y</script>",
    });

    expect(crm.addComment).toHaveBeenCalledTimes(1);
    const [leadName, html, author] = crm.addComment.mock.calls[0];
    expect(leadName).toBe("CRM-LEAD-2026-00042");
    expect(author).toEqual({ email: "contact@ebatt.ai", name: "ebatt.ai website" });
    expect(html).toContain("<p>Form: calculator_export</p>");
    expect(html).toContain("<p>Tool: IEEE485</p>");
    expect(html).toContain("<p>Lead stage: New</p>");
    expect(html).toMatch(/Marketing consent: yes \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} Pacific\/Auckland\)/);
    expect(html).toContain("<p>Company: &lt;script&gt;x&lt;/script&gt;</p>");
    expect(html).toContain("<p>Project: &lt;script&gt;y&lt;/script&gt;</p>");
    expect(html).not.toContain("<script>");
  });

  it("should still report success and log one PII-free note-failed line when addComment rejects", async () => {
    crm.addComment.mockRejectedValue(
      new ERPNextError(ERPNextErrorCode.FORBIDDEN, `comment on ${input.email} denied`, 403),
    );

    const result = await captureLeadAsync(input);

    expect(result.erpnext).toEqual({ success: true, leadName: "CRM-LEAD-2026-00042", isNew: true });
    expect(events("lead_capture_crm_note_failed")).toEqual([
      { event: "lead_capture_crm_note_failed", status: 403, code: "ERPNEXT_FORBIDDEN" },
    ]);
    const text = errorSpy.mock.calls.flat().map(String).join("\n");
    for (const value of [input.email, input.fullName, "Analytical Engines Ltd"]) {
      expect(text).not.toContain(value);
    }
    expect(sendResendEmail).not.toHaveBeenCalled();
  });

  it("should report failure, log lead_capture_erpnext_failed and alert when upsertLead rejects with a 417", async () => {
    crm.upsertLead.mockRejectedValue(
      new ERPNextError(ERPNextErrorCode.VALIDATION_ERROR, "Validation error", 417),
    );

    const result = await captureLeadAsync(input);

    expect(result.erpnext).toEqual({ success: false, error: "Validation error (HTTP 417)" });
    expect(events("lead_capture_erpnext_failed")).toEqual([
      expect.objectContaining({ status: 417, code: "ERPNEXT_VALIDATION_ERROR" }),
    ]);
    expect(crm.addComment).not.toHaveBeenCalled();
    expect(sendResendEmail).toHaveBeenCalledTimes(1);
    const [params] = vi.mocked(sendResendEmail).mock.calls[0];
    expect(params.subject).toBe(CRM_SUBJECT);
    expect(params.text).toContain("This lead was NOT saved to the CRM (crm.ethospower.ai).");
    expect(params.text).toContain("CRM error: Validation error (HTTP 417)");
  });

  it("should report failure and alert when CRM credentials are missing", async () => {
    vi.mocked(createFrappeCrmLeadClient).mockImplementation(() => {
      throw new Error("CRM_URL environment variable is required");
    });

    const result = await captureLeadAsync(input);

    expect(result.erpnext).toEqual({
      success: false,
      error: "CRM_URL environment variable is required",
    });
    expect(crm.upsertLead).not.toHaveBeenCalled();
    expect(createERPNextLeadClient).not.toHaveBeenCalled();
    expect(sendResendEmail).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendResendEmail).mock.calls[0][0].subject).toBe(CRM_SUBJECT);
  });

  it("should note 'Marketing consent: no' for a report-only lead (EBATT-BUGFIX-240)", async () => {
    await captureLeadAsync(input, { reportOnly: true });

    expect(input.consent).toBe(true);
    const [, html] = crm.addComment.mock.calls[0];
    expect(html).toContain("<p>Marketing consent: no</p>");
    expect(html).not.toMatch(/Marketing consent: yes/);
  });

  it("should say 'Marketing consent: no' in the CRM-failure alert for a report-only lead (EBATT-BUGFIX-240)", async () => {
    crm.upsertLead.mockRejectedValue(
      new ERPNextError(ERPNextErrorCode.VALIDATION_ERROR, "Validation error", 417),
    );

    await captureLeadAsync(input, { reportOnly: true });

    const [params] = vi.mocked(sendResendEmail).mock.calls[0];
    expect(params.text).toContain("Marketing consent: no");
    expect(params.text).not.toContain("Marketing consent: yes");
  });

  it("should name the CRM in crmFailureSubject on frappe-crm and keep the ERPNext subject byte-identical", () => {
    expect(crmFailureSubject()).toBe(CRM_SUBJECT);
    expect(crmFailureSubject("erpnext")).toBe("CRM write failed — lead not saved to ERPNext");
  });
});
