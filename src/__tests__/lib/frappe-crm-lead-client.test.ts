import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import {
  FrappeCrmLeadClient,
  createFrappeCrmLeadClient,
  crmDatetime,
  splitFullName,
  type CrmLeadCreateData,
} from "@/lib/frappe-crm/crm-lead-client";
import { leadCrmLabel, resolveLeadCrmTarget } from "@/lib/lead-pipeline/crm-target";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import { ERPNextError } from "@/lib/erpnext/client";

/**
 * EBATT-FRAPPE-CRM Sprint 1: Frappe CRM lead client and the LEAD_CRM_TARGET switch.
 * fetch is stubbed; no request leaves the process (SPEC §2.3).
 */
const BASE_URL = "https://crm.example.com";
const ENGAGED_AT = "2026-10-05 03:04:05";
const CREATE_DATA: CrmLeadCreateData = {
  first_name: "Ada",
  last_name: "Lovelace",
  email: "ada@example.com",
  source: "Website",
  status: "New",
  business_unit: "ebatt",
  last_engagement_at: ENGAGED_AT,
};

let mockFetch: Mock;

function okJson(body: unknown): Response {
  return { ok: true, status: 200, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) } as Response;
}

function newClient(): FrappeCrmLeadClient {
  return new FrappeCrmLeadClient({ baseUrl: BASE_URL, apiKey: "test-key", apiSecret: "test-secret" });
}

function call(index: number): { url: string; init: RequestInit } {
  const [url, init] = mockFetch.mock.calls[index] as [string, RequestInit];
  return { url, init };
}

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("FrappeCrmLeadClient", () => {
  it("should GET /api/resource/CRM%20Lead with a URL-encoded email filter and name/email fields when finding by email", async () => {
    mockFetch.mockResolvedValueOnce(okJson({ data: [] }));
    const email = 'a+b"c@example.com';
    await newClient().findLeadByEmail(email);

    const { url, init } = call(0);
    const parsed = new URL(url);
    expect(init.method).toBe("GET");
    expect(parsed.pathname).toBe("/api/resource/CRM%20Lead");
    expect(JSON.parse(parsed.searchParams.get("filters") ?? "")).toEqual([["email", "=", email]]);
    expect(JSON.parse(parsed.searchParams.get("fields") ?? "")).toEqual(["name", "email"]);
    expect(parsed.searchParams.get("limit_page_length")).toBe("1");
    expect(url).not.toContain("+");
    expect(url).toContain("%2B");
  });

  it("should return null when the list is empty, and the first row otherwise", async () => {
    mockFetch
      .mockResolvedValueOnce(okJson({ data: [] }))
      .mockResolvedValueOnce(okJson({ data: [{ name: "CRM-LEAD-1", email: "ada@example.com" }, { name: "CRM-LEAD-2" }] }));
    const client = newClient();
    expect(await client.findLeadByEmail("ada@example.com")).toBeNull();
    expect(await client.findLeadByEmail("ada@example.com")).toEqual({ name: "CRM-LEAD-1", email: "ada@example.com" });
  });

  it("should POST the create body when no lead exists and PUT only last_engagement_at when one does", async () => {
    mockFetch
      .mockResolvedValueOnce(okJson({ data: [] }))
      .mockResolvedValueOnce(okJson({ data: { name: "CRM-LEAD-1" } }))
      .mockResolvedValueOnce(okJson({ data: [{ name: "CRM-LEAD-2" }] }))
      .mockResolvedValueOnce(okJson({ data: { name: "CRM-LEAD-2" } }))
      .mockResolvedValueOnce(okJson({ data: [{ name: "Lead A/B 3" }] }))
      .mockResolvedValueOnce(okJson({ data: { name: "Lead A/B 3" } }));
    const client = newClient();
    const update = { last_engagement_at: ENGAGED_AT };

    const created = await client.upsertLead("ada@example.com", CREATE_DATA, update);
    expect(created).toEqual({ lead: { name: "CRM-LEAD-1" }, isNew: true });
    expect(call(1).init.method).toBe("POST");
    expect(call(1).url).toBe(`${BASE_URL}/api/resource/CRM%20Lead`);
    expect(JSON.parse(call(1).init.body as string)).toEqual(CREATE_DATA);

    const updated = await client.upsertLead("ada@example.com", CREATE_DATA, update);
    expect(updated).toEqual({ lead: { name: "CRM-LEAD-2" }, isNew: false });
    expect(call(3).init.method).toBe("PUT");
    expect(call(3).url).toBe(`${BASE_URL}/api/resource/CRM%20Lead/CRM-LEAD-2`);
    expect(JSON.parse(call(3).init.body as string)).toEqual({ last_engagement_at: ENGAGED_AT });

    await client.upsertLead("ada@example.com", CREATE_DATA, update);
    expect(call(5).url).toBe(`${BASE_URL}/api/resource/CRM%20Lead/Lead%20A%2FB%203`);
  });

  it("should POST reference_doctype, reference_name, content, comment_email and comment_by to frappe.desk.form.utils.add_comment", async () => {
    mockFetch.mockResolvedValueOnce(okJson({ message: {} }));
    await newClient().addComment("CRM-LEAD-1", "<p>Website lead</p>", { email: "bot@example.com", name: "eBatt Website" });

    const { url, init } = call(0);
    expect(init.method).toBe("POST");
    expect(url).toBe(`${BASE_URL}/api/method/frappe.desk.form.utils.add_comment`);
    expect(JSON.parse(init.body as string)).toEqual({
      reference_doctype: "CRM Lead",
      reference_name: "CRM-LEAD-1",
      content: "<p>Website lead</p>",
      comment_email: "bot@example.com",
      comment_by: "eBatt Website",
    });
  });

  it("should send token auth and throw ERPNextError FORBIDDEN on a 403", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve(JSON.stringify({ exc: "PermissionError" })),
    } as Response);

    const error = await newClient().findLeadByEmail("ada@example.com").catch((e: unknown) => e);
    const headers = call(0).init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("token test-key:test-secret");
    expect(error).toBeInstanceOf(ERPNextError);
    expect((error as ERPNextError).code).toBe("ERPNEXT_FORBIDDEN");
    expect((error as ERPNextError).statusCode).toBe(403);
  });
});

describe("createFrappeCrmLeadClient", () => {
  const FULL_ENV = { CRM_URL: BASE_URL, CRM_API_KEY: "test-key", CRM_API_SECRET: "test-secret" };

  it.each(["CRM_URL", "CRM_API_KEY", "CRM_API_SECRET"] as const)(
    "should throw before any fetch when %s is missing",
    (missing) => {
      vi.stubEnv(missing, "");
      const env = { ...FULL_ENV, [missing]: undefined };
      expect(() => createFrappeCrmLeadClient(env)).toThrow(`${missing} environment variable is required`);
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it("should return a client when all three values are present", () => {
    expect(createFrappeCrmLeadClient(FULL_ENV)).toBeInstanceOf(FrappeCrmLeadClient);
  });
});

describe("crm-lead-client helpers", () => {
  it("should split full names into first and last name", () => {
    expect(splitFullName("Ada")).toEqual({ first_name: "Ada" });
    expect(splitFullName("  Ada  King Lovelace ")).toEqual({ first_name: "Ada", last_name: "King Lovelace" });
  });

  it("should format crmDatetime in an explicit UTC zone exactly as the previous UTC output", () => {
    expect(crmDatetime(new Date("2026-10-05T03:04:05.678Z"), "UTC")).toBe("2026-10-05 03:04:05");
  });

  it("should default crmDatetime to the CRM site zone (NZDT, +13)", () => {
    expect(crmDatetime(new Date("2026-10-05T11:53:07Z"))).toBe("2026-10-06 00:53:07");
  });

  it("should format NZ winter time (NZST, +12)", () => {
    expect(crmDatetime(new Date("2026-06-01T00:00:00Z"))).toBe("2026-06-01 12:00:00");
  });

  it("should cross the 2026-09-27 NZ DST start correctly", () => {
    expect(crmDatetime(new Date("2026-09-26T13:59:59Z"))).toBe("2026-09-27 01:59:59");
    expect(crmDatetime(new Date("2026-09-26T14:00:00Z"))).toBe("2026-09-27 03:00:00");
  });

  it("should render site-time midnight as 00, never 24", () => {
    expect(crmDatetime(new Date("2026-06-01T12:00:00Z"))).toBe("2026-06-02 00:00:00");
  });

  it("should zero-pad single-digit fields", () => {
    expect(crmDatetime(new Date("2026-01-02T03:04:05Z"), "UTC")).toBe("2026-01-02 03:04:05");
  });

  it("should read the default zone from PLATFORM_CONFIG", () => {
    expect(PLATFORM_CONFIG.frappeCrm.siteTimeZone).toBe("Pacific/Auckland");
  });
});

describe("resolveLeadCrmTarget", () => {
  it('should select frappe-crm only for exactly "frappe-crm"', () => {
    // An explicit undefined falls through to the process.env default; pin it empty.
    vi.stubEnv("LEAD_CRM_TARGET", "");
    expect(resolveLeadCrmTarget("frappe-crm")).toBe("frappe-crm");
    for (const value of [undefined, "", "erpnext", "Frappe-CRM"]) {
      expect(resolveLeadCrmTarget(value)).toBe("erpnext");
    }
  });

  it("should read LEAD_CRM_TARGET from process.env at call time when no argument is given", () => {
    vi.stubEnv("LEAD_CRM_TARGET", "frappe-crm");
    expect(resolveLeadCrmTarget()).toBe("frappe-crm");
    vi.stubEnv("LEAD_CRM_TARGET", "erpnext");
    expect(resolveLeadCrmTarget()).toBe("erpnext");
  });

  it("should label each target for the admin alert copy", () => {
    expect(leadCrmLabel("erpnext")).toBe("ERPNext");
    expect(leadCrmLabel("frappe-crm")).toBe("the CRM (crm.ethospower.ai)");
  });
});
