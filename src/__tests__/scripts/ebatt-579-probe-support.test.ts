/**
 * EBATT-BUGFIX-3489 (#3489) — the pure decisions behind the EBATT-579 live probe.
 *
 * These pin the two things a scoped run could otherwise silently lose: the
 * `cf-connecting-ip` header is sent to a local preview only (Cloudflare's edge answers it
 * with 403 error code 1000 everywhere else), and RA-579c reads/cleans the CRM that
 * `LEAD_CRM_TARGET` selects (production is `frappe-crm`, so the Lead is a `CRM Lead`).
 * No network, no preview, no `process.exit`, no mutation of `process.env`.
 */
import { describe, expect, it } from "vitest";
import {
  absentNotice,
  crmCommentDeletePath,
  crmCommentsPath,
  crmLeadDeletePath,
  crmLeadLookupPath,
  deliverySkipReason,
  enquiryPostHeaders,
  frappeCrmCredentials,
  isLocalBaseUrl,
  missingCredentialVars,
  readBackTarget,
  targetLabel,
} from "../../../scripts/lib/ebatt-579-probe-support";

const CONTENT_TYPE = "application/json";
const IP = "203.0.113.7";

describe("isLocalBaseUrl", () => {
  it("is true for the three local preview hosts", () => {
    for (const base of ["http://localhost:8788", "http://127.0.0.1:8788", "http://[::1]:8788"]) {
      expect(isLocalBaseUrl(base), base).toBe(true);
    }
    expect(isLocalBaseUrl("https://LOCALHOST")).toBe(true);
  });

  it("is false for any non-local host and for an unparseable URL", () => {
    for (const base of ["https://ebatt.ai", "http://localhost.evil.example", "http://notlocalhost", "not a url", ""]) {
      expect(isLocalBaseUrl(base), base).toBe(false);
    }
  });
});

describe("enquiryPostHeaders", () => {
  it("adds cf-connecting-ip for a local BASE_URL", () => {
    expect(enquiryPostHeaders("http://localhost:8788", IP, CONTENT_TYPE)).toEqual({
      "content-type": CONTENT_TYPE,
      "cf-connecting-ip": IP,
    });
  });

  it("omits cf-connecting-ip entirely for a non-local BASE_URL", () => {
    const headers = enquiryPostHeaders("https://ebatt.ai", IP, CONTENT_TYPE);
    expect(headers).toEqual({ "content-type": CONTENT_TYPE });
    expect(headers).not.toHaveProperty("cf-connecting-ip");
  });
});

describe("readBackTarget", () => {
  it('is "frappe-crm" only for the exact value', () => {
    expect(readBackTarget({ LEAD_CRM_TARGET: "frappe-crm" })).toBe("frappe-crm");
    for (const value of ["erpnext", "", undefined, "Frappe-CRM"]) {
      expect(readBackTarget({ LEAD_CRM_TARGET: value }), String(value)).toBe("erpnext");
    }
  });
});

describe("missingCredentialVars", () => {
  it("is empty when every variable for the target is set", () => {
    expect(
      missingCredentialVars("frappe-crm", {
        CRM_URL: "https://crm.ethospower.ai",
        CRM_API_KEY: "k",
        CRM_API_SECRET: "s",
      }),
    ).toEqual([]);
  });

  it("names the CRM variables that are unset or empty", () => {
    expect(missingCredentialVars("frappe-crm", { CRM_URL: "https://crm.ethospower.ai" })).toEqual([
      "CRM_API_KEY",
      "CRM_API_SECRET",
    ]);
    expect(missingCredentialVars("frappe-crm", { CRM_URL: "", CRM_API_KEY: "k", CRM_API_SECRET: "s" })).toEqual([
      "CRM_URL",
    ]);
  });

  it("names the ERPNext variables the same way", () => {
    expect(missingCredentialVars("erpnext", { ERPNEXT_URL: "https://erp.example" })).toEqual([
      "ERPNEXT_API_KEY",
      "ERPNEXT_API_SECRET",
    ]);
    expect(
      missingCredentialVars("erpnext", {
        ERPNEXT_URL: "https://erp.example",
        ERPNEXT_API_KEY: "k",
        ERPNEXT_API_SECRET: "s",
      }),
    ).toEqual([]);
  });
});

describe("frappeCrmCredentials", () => {
  it("is null when any credential is missing", () => {
    expect(frappeCrmCredentials({ CRM_URL: "https://crm.example", CRM_API_KEY: "k" })).toBeNull();
    expect(frappeCrmCredentials({ CRM_URL: "", CRM_API_KEY: "k", CRM_API_SECRET: "s" })).toBeNull();
    expect(frappeCrmCredentials({})).toBeNull();
  });

  it("builds token auth and strips trailing slashes from the URL", () => {
    expect(
      frappeCrmCredentials({
        CRM_URL: "https://crm.ethospower.ai///",
        CRM_API_KEY: "K",
        CRM_API_SECRET: "S",
      }),
    ).toEqual({ url: "https://crm.ethospower.ai", auth: "token K:S" });
  });
});

describe("ABSENT copy", () => {
  it("pins the legacy ERPNext notice byte for byte", () => {
    expect(absentNotice("erpnext")).toBe(
      "RA-579b: ERPNext credentials are absent in this preview. The enquiry was validated, rate-limited and refused with a visible 503 at the ERPNext client boundary. Delivery to ERPNext and survival of the paragraph are NOT proven by this run.",
    );
  });

  it("names Frappe CRM in the same three places for the CRM target", () => {
    expect(absentNotice("frappe-crm")).toBe(
      "RA-579b: Frappe CRM credentials are absent in this preview. The enquiry was validated, rate-limited and refused with a visible 503 at the Frappe CRM client boundary. Delivery to Frappe CRM and survival of the paragraph are NOT proven by this run.",
    );
  });

  it("pins the legacy ERPNext skip reason byte for byte", () => {
    expect(deliverySkipReason("erpnext")).toBe("ERPNext credentials absent; delivery not proven");
    expect(deliverySkipReason("frappe-crm")).toBe("Frappe CRM credentials absent; delivery not proven");
  });
});

describe("CRM read/delete URLs", () => {
  const email = "ra-579-abcdef12@example.com";
  const lead = "CRM-LEAD-2026-00069";

  it("looks up the CRM Lead by email with name, email and organization", () => {
    const url = new URL(crmLeadLookupPath(email), "https://crm.example");
    expect(url.pathname).toBe("/api/resource/CRM%20Lead");
    expect(JSON.parse(url.searchParams.get("filters") ?? "")).toEqual([["email", "=", email]]);
    expect(JSON.parse(url.searchParams.get("fields") ?? "")).toEqual(["name", "email", "organization"]);
  });

  it("lists the CRM Lead's timeline Comments", () => {
    const url = new URL(crmCommentsPath(lead), "https://crm.example");
    expect(url.pathname).toBe("/api/resource/Comment");
    expect(JSON.parse(url.searchParams.get("filters") ?? "")).toEqual([
      ["reference_doctype", "=", "CRM Lead"],
      ["reference_name", "=", lead],
      ["comment_type", "=", "Comment"],
    ]);
    expect(JSON.parse(url.searchParams.get("fields") ?? "")).toEqual(["name", "content"]);
  });

  it("percent-encodes a name with a space and a slash", () => {
    expect(crmLeadDeletePath("a b/c")).toBe("/api/resource/CRM%20Lead/a%20b%2Fc");
    expect(crmCommentDeletePath("a b/c")).toBe("/api/resource/Comment/a%20b%2Fc");
  });
});

describe("targetLabel", () => {
  it("names each target", () => {
    expect(targetLabel("erpnext")).toBe("ERPNext");
    expect(targetLabel("frappe-crm")).toBe("Frappe CRM");
  });
});
