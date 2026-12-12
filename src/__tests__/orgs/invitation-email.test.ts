/**
 * EBATT-669 Sprint 4: the invitation email, with `fetch` stubbed.
 *
 * Proves: no key answers false without a fetch; a 2xx answers true and the body carries the
 * tenant's from address, the invitee, the A8 subject ("join Kereru Power on eBatt" for the Kereru Power
 * org on the Kereru Power site), the sign-in URL and the YYYY-MM-DD expiry; a differently named org
 * is named against the site's display name; a non-2xx and a rejected fetch both answer false; the
 * org name is escaped in HTML and raw in text; no inviter address is included.
 * Does NOT prove real delivery (the preview's Resend key is a dummy, plan F4.1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantConfig } from "@/lib/api/tenant";
import { sendInvitationEmail } from "@/lib/orgs/invitation-email";

const KERERU: TenantConfig = {
  id: "kereru", name: "Kereru Power", domain: "kereru.example",
  displayName: "Kereru Power", fromEmail: "Kereru Power <reports@kereru.example>",
  replyToEmail: "support@kereru.example", corsOrigin: "https://kereru.example",
  cookieDomain: "kereru.example", stripeProductPrefix: "kereru", sourceSite: "kereru.example",
};
const EBATT: TenantConfig = {
  ...KERERU, id: "ebatt", name: "eBatt.ai", domain: "ebatt.ai", displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>", corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
};

const EXPIRES_AT = "2026-11-22 10:00:00";
const fetchMock = vi.fn();

/** The JSON body of the first fetch call. */
function sentBody(): Record<string, unknown> {
  const call = fetchMock.mock.calls[0] as [string, { body: string }];
  return JSON.parse(call[1].body) as Record<string, unknown>;
}

const send = (overrides: Partial<Parameters<typeof sendInvitationEmail>[0]> = {}) =>
  sendInvitationEmail({
    apiKey: "test-key", tenant: KERERU, orgName: "Kereru Power",
    email: "invitee@example.test", expiresAt: EXPIRES_AT, ...overrides,
  });

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendInvitationEmail (EBATT-669 Sprint 4)", () => {
  it("should answer false without a fetch when no key is configured", async () => {
    expect(await send({ apiKey: undefined })).toBe(false);
    expect(await send({ apiKey: "" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should send through Resend and answer true on a 2xx", async () => {
    expect(await send()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe("https://api.resend.com/emails");
    const body = sentBody();
    expect(body.from).toBe(KERERU.fromEmail);
    expect(body.to).toBe("invitee@example.test");
    expect(body.subject).toBe("You're invited to join Kereru Power on eBatt");
    expect(String(body.text)).toContain("https://kereru.example/auth/login");
    expect(String(body.text)).toContain("2026-11-22");
    const privacyLine =
      "Kereru Power gave us your email address to send you this. How we handle it: https://ebatt.ai/privacy";
    expect(String(body.text)).toContain(privacyLine);
    expect(String(body.html)).toContain(`<p>${privacyLine}</p>`);
  });

  it("should name a differently named org against the site's display name (A8)", async () => {
    await send({ tenant: EBATT, orgName: "RA 669 Vendor" });

    expect(sentBody().subject).toBe("You're invited to join RA 669 Vendor on eBatt.ai");
  });

  it("should answer false on a non-2xx response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401 });

    expect(await send()).toBe(false);
  });

  it("should answer false when the fetch rejects", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));

    expect(await send()).toBe(false);
  });

  it("should escape the org name in the HTML part and keep it raw in the text part", async () => {
    await send({ orgName: '<b>x</b>' });

    const body = sentBody();
    expect(String(body.html)).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(String(body.html)).not.toContain("<b>x</b>");
    expect(String(body.text)).toContain("<b>x</b>");
    expect(String(body.text)).toContain(
      "<b>x</b> gave us your email address to send you this. How we handle it: https://ebatt.ai/privacy",
    );
    expect(String(body.html)).toContain(
      "&lt;b&gt;x&lt;/b&gt; gave us your email address to send you this.",
    );
    expect(String(body.html)).not.toContain("<b>x</b> gave us");
  });

  it("should never include an inviter address", async () => {
    await send({ email: "invitee@example.test" });

    expect(JSON.stringify(sentBody())).not.toContain("owner@example.test");
  });
});
