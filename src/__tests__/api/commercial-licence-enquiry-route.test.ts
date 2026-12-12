/**
 * POST /api/v1/commercial-licence/enquiries (EBATT-579 Sprint 1, SPEC §5 T1-T9).
 * The ERPNext lead client is mocked; ERPNextError is the real class, so the route's
 * instanceof branch runs. Nonces are fixed literals (deterministic, but distinctive).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";
import { ERPNextError } from "@/lib/erpnext/client";
import { ERPNextErrorCode } from "@/lib/erpnext/types";

vi.mock("@/lib/erpnext/lead-client", () => ({ createERPNextLeadClient: vi.fn() }));
// Only the factory is mocked: crmDatetime and splitFullName stay real (EBATT-FRAPPE-CRM).
vi.mock("@/lib/frappe-crm/crm-lead-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/frappe-crm/crm-lead-client")>()),
  createFrappeCrmLeadClient: vi.fn(),
}));

import { createERPNextLeadClient } from "@/lib/erpnext/lead-client";
import { createFrappeCrmLeadClient } from "@/lib/frappe-crm/crm-lead-client";
import { POST } from "@/app/api/v1/commercial-licence/enquiries/route";

const mockCreate = createERPNextLeadClient as ReturnType<typeof vi.fn>;
const upsertLead = vi.fn();
const addComment = vi.fn();

const ENQUIRY = {
  name: "nonce-name-7f3a", company: "nonce-company-91c2",
  email: "nonce-email-4be8@example.com", message: "nonce-paragraph-d05e: a dealer configurator",
};
const VALUES = Object.values(ENQUIRY);

function post(body: string, opts: { ip?: string; contentType?: string } = {}): Promise<Response> {
  const req = new NextRequest("http://localhost/api/v1/commercial-licence/enquiries", {
    method: "POST",
    headers: { "cf-connecting-ip": opts.ip ?? "203.0.113.7", "content-type": opts.contentType ?? "application/json" },
    body,
  });
  return POST(req);
}
const postJson = (obj: unknown, ip?: string): Promise<Response> => post(JSON.stringify(obj), { ip });

beforeEach(() => {
  _resetRollingWindow();
  vi.restoreAllMocks();
  upsertLead.mockReset().mockResolvedValue({ lead: { name: "LEAD-0001", lead_name: "x" }, isNew: true });
  addComment.mockReset().mockResolvedValue(undefined);
  mockCreate.mockReset().mockReturnValue({ upsertLead, addComment });
});

describe("POST /api/v1/commercial-licence/enquiries", () => {
  it("T1 should upsert the Lead and file the paragraph as a Comment when the enquiry is valid", async () => {
    const res = await postJson({ ...ENQUIRY, message: `  ${ENQUIRY.message}  ` });
    expect(res.status).toBe(200);
    expect((await res.json()).result.received).toBe(true);
    expect(upsertLead).toHaveBeenCalledTimes(1);
    const [email, create, update] = upsertLead.mock.calls[0];
    expect(email).toBe(ENQUIRY.email);
    expect(create).toEqual({
      lead_name: ENQUIRY.name, email_id: ENQUIRY.email, company_name: ENQUIRY.company, source: "Website",
      source_site: "ebatt.ai", source_type: "contact_form", tool_used: "Other", lead_stage: "New",
    });
    expect(update).toEqual({ source_site: "ebatt.ai", last_engagement_at: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/) });
    expect(addComment).toHaveBeenCalledTimes(1);
    const [doctype, docname, content] = addComment.mock.calls[0];
    expect([doctype, docname]).toEqual(["Lead", "LEAD-0001"]);
    expect(content).toContain(`<p>${ENQUIRY.message}</p>`);
    expect(content).toContain(`Company: ${ENQUIRY.company}`);
  });

  it("T2 should not echo any submitted value in a successful response", async () => {
    const text = await (await postJson(ENQUIRY)).text();
    for (const v of VALUES) expect(text).not.toContain(v);
  });

  it("T3 should HTML-escape the paragraph and turn newlines into <br> in the Comment", async () => {
    await postJson({ ...ENQUIRY, message: '<img src=x onerror=alert(1)> & "q"\nline2' });
    const content: string = addComment.mock.calls[0][2];
    expect(content).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;<br>line2");
    expect(content).not.toContain("<img");
  });

  it("T4 should return 400 validation_failed with no details and no echo when the schema fails", async () => {
    const res = await postJson({ ...ENQUIRY, email: "bad-nonce-e1f9" });
    const text = await res.text();
    const body = JSON.parse(text);
    expect(res.status).toBe(400);
    expect(body.error).toMatchObject({ type: "validation_error", message: "validation_failed" });
    expect("details" in body.error).toBe(false);
    expect(text).not.toContain("bad-nonce-e1f9");
    const { company: _omit, ...noCompany } = ENQUIRY;
    for (const bad of [{ ...ENQUIRY, message: "   " }, noCompany, { ...ENQUIRY, message: "a".repeat(5001) }, { ...ENQUIRY, extra: 1 }]) {
      const r = await postJson(bad);
      expect(r.status).toBe(400);
      expect((await r.json()).error.message).toBe("validation_failed");
    }
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("T5 should reject malformed JSON with 400 and a non-JSON content type with 415", async () => {
    const malformed = await post("{not json");
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.message).toBe("Invalid JSON body");
    const plain = await post(JSON.stringify(ENQUIRY), { contentType: "text/plain" });
    expect(plain.status).toBe(415);
    expect((await plain.json()).error.message).toBe("Unsupported content type");
    for (const m of [mockCreate, upsertLead, addComment]) expect(m).not.toHaveBeenCalled();
  });

  it("T5b should 415 a text/plain essence that merely mentions application/json, and accept JSON params/case", async () => {
    const smuggled = await post(JSON.stringify(ENQUIRY), { contentType: "text/plain; x=application/json" });
    expect(smuggled.status).toBe(415);
    expect((await smuggled.json()).error.message).toBe("Unsupported content type");
    for (const m of [mockCreate, upsertLead, addComment]) expect(m).not.toHaveBeenCalled();
    for (const contentType of ["application/json; charset=utf-8", "Application/JSON"]) {
      expect((await post(JSON.stringify(ENQUIRY), { contentType })).status).toBe(200);
    }
  });

  it("T6 should return 503 before any ERPNext call when credentials are absent", async () => {
    mockCreate.mockImplementation(() => { throw new Error("ERPNext credentials not configured"); });
    const res = await postJson(ENQUIRY);
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toBe("Service temporarily unavailable");
    expect(upsertLead).not.toHaveBeenCalled();
  });

  it("T7 should return 502 and log only code and status when the upsert fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    upsertLead.mockRejectedValue(new ERPNextError(ERPNextErrorCode.VALIDATION_ERROR, "x", 417, ENQUIRY.email));
    const res = await postJson(ENQUIRY);
    expect(res.status).toBe(502);
    expect((await res.json()).error.message).toBe("Upstream service error");
    expect(addComment).not.toHaveBeenCalled();
    const logged = spy.mock.calls.flat().map(String).join(" ");
    expect(logged).toContain("HTTP 417");
    for (const v of VALUES) expect(logged).not.toContain(v);
  });

  it("T8 should return 502, never 2xx, when the Comment write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    addComment.mockRejectedValue(new Error("comment insert refused"));
    const res = await postJson(ENQUIRY);
    expect(res.status).toBe(502);
    expect(upsertLead).toHaveBeenCalledTimes(1);
  });

  it("T9 should admit 3 valid requests per IP per hour, ignoring invalid ones, then return 429", async () => {
    for (let i = 0; i < 5; i += 1) expect((await postJson({ ...ENQUIRY, extra: i })).status).toBe(400);
    for (let i = 0; i < 3; i += 1) expect((await postJson(ENQUIRY)).status).toBe(200);
    const limited = await postJson(ENQUIRY);
    expect(limited.status).toBe(429);
    expect(Number.parseInt(limited.headers.get("Retry-After") ?? "", 10)).toBeGreaterThanOrEqual(1);
    expect((await limited.json()).error.type).toBe("rate_limit_exceeded");
    expect(upsertLead).toHaveBeenCalledTimes(3);
    expect((await postJson(ENQUIRY, "203.0.113.8")).status).toBe(200);
  });
});

describe("POST /api/v1/commercial-licence/enquiries on the Frappe CRM target (EBATT-FRAPPE-CRM)", () => {
  const mockCrmCreate = createFrappeCrmLeadClient as ReturnType<typeof vi.fn>;
  const crmUpsert = vi.fn();
  const crmComment = vi.fn();
  const CRM_DATETIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/;

  beforeEach(() => {
    process.env.LEAD_CRM_TARGET = "frappe-crm";
    crmUpsert.mockReset().mockResolvedValue({ lead: { name: "CRM-LEAD-0001" }, isNew: true });
    crmComment.mockReset().mockResolvedValue(undefined);
    mockCrmCreate.mockReset().mockReturnValue({ upsertLead: crmUpsert, addComment: crmComment });
  });

  afterEach(() => {
    delete process.env.LEAD_CRM_TARGET;
  });

  it("should upsert a CRM Lead and add the escaped enquiry as a comment, never constructing the ERPNext client", async () => {
    const res = await postJson({ ...ENQUIRY, company: "Acme & <Co>" });
    expect(res.status).toBe(200);
    expect((await res.json()).result.received).toBe(true);
    expect(crmUpsert).toHaveBeenCalledTimes(1);
    expect(crmUpsert).toHaveBeenCalledWith(
      ENQUIRY.email,
      {
        first_name: ENQUIRY.name, email: ENQUIRY.email, organization: "Acme & <Co>", source: "Website",
        status: "New", business_unit: "ebatt", last_engagement_at: expect.stringMatching(CRM_DATETIME),
      },
      { last_engagement_at: expect.stringMatching(CRM_DATETIME) },
    );
    expect(crmComment).toHaveBeenCalledTimes(1);
    const [leadName, content, author] = crmComment.mock.calls[0];
    expect(leadName).toBe("CRM-LEAD-0001");
    expect(content).toContain("Company: Acme &amp; &lt;Co&gt;");
    expect(content).toContain(`<p>${ENQUIRY.message}</p>`);
    expect(author).toEqual({ email: "contact@ebatt.ai", name: "ebatt.ai website" });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it("should split a multi-word name into first_name and last_name", async () => {
    expect((await postJson({ ...ENQUIRY, name: "Ada  King Lovelace" })).status).toBe(200);
    expect(crmUpsert.mock.calls[0][1]).toMatchObject({ first_name: "Ada", last_name: "King Lovelace" });
  });

  it("should return 503 and make no CRM call when createFrappeCrmLeadClient throws", async () => {
    mockCrmCreate.mockImplementation(() => { throw new Error("CRM_API_KEY environment variable is required"); });
    const res = await postJson(ENQUIRY);
    expect(res.status).toBe(503);
    expect((await res.json()).error.message).toBe("Service temporarily unavailable");
    for (const m of [crmUpsert, crmComment, mockCreate]) expect(m).not.toHaveBeenCalled();
  });

  it("should return 502 with no submitted value in the body or the log line when upsertLead rejects with ERPNextError 403", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    crmUpsert.mockRejectedValue(new ERPNextError(ERPNextErrorCode.FORBIDDEN, "x", 403, ENQUIRY.email));
    const res = await postJson(ENQUIRY);
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(JSON.parse(text).error.message).toBe("Upstream service error");
    expect(crmComment).not.toHaveBeenCalled();
    const logged = spy.mock.calls.flat().map(String).join(" ");
    expect(logged).toContain("HTTP 403");
    for (const v of VALUES) {
      expect(logged).not.toContain(v);
      expect(text).not.toContain(v);
    }
  });

  it("should return 502 when addComment rejects, because the paragraph is the enquiry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    crmComment.mockRejectedValue(new Error("comment insert refused"));
    const res = await postJson(ENQUIRY);
    expect(res.status).toBe(502);
    expect(crmUpsert).toHaveBeenCalledTimes(1);
  });
});
