/**
 * EBATT-707 Sprint 2: src/lib/interviews/invitation-email.ts over the real sender code (SPEC §5
 * Sprint 2 cases 12-13, amendments A1 and A3(i)). No SQLite and no module mocks: `fetch` is the
 * only boundary, spied so the Idempotency-Key and the no-key path are asserted on the real
 * `sendResendEmail`.
 *
 * A1 pins the wording as literals written out here, never imported from the production module:
 * `invitation@1`'s four sentences stay byte-identical and `invitation@2` adds the address source,
 * the reward sentence and the postal address. A wording change needs a new version AND a bump of
 * the active consent-text version, which un-confirms every gate. The claimed value is a test-only
 * cast (the A4 scan excludes test paths), so production keeps exactly one `as ClaimedInvitation`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  INTERVIEW_INVITATION_WORDING, INTERVIEW_INVITATION_WORDINGS, INTERVIEW_URL,
  buildInvitationMessage, sendInterviewInvitationEmail,
} from "@/lib/interviews/invitation-email";
import type { ClaimedInvitation } from "@/lib/interviews/invitation-send";

/** A claimed invitation for the message tests; the brand is test-only. */
const claimedInvitation = (personName: string | null): ClaimedInvitation => ({
  id: "iinv_email_1",
  email: "ada@example.com",
  personName,
  sendAttempt: 1,
  gateConfirmationId: "igc_1",
} as ClaimedInvitation);

const SENDER = { apiKey: "test-key", fromEmail: "eBatt Limited <contact@ebatt.ai>" };

const BASE_PARAGRAPHS = [
  "Hello Ada,",
  "eBatt Limited, the company behind ebatt.ai, would like to ask you some questions about how " +
    "your business works with batteries, its suppliers and its customers. Your answers help us " +
    "decide what ebatt.ai should do. Taking part is optional.",
  "To start, open https://ebatt.ai/interview and sign in, or create an account, with this email address.",
  "If you create an account, confirm your email address and then open https://ebatt.ai/interview " +
    "again. The confirmation link may open in a different browser, which does not bring you back " +
    "to the questions.",
];

const ADDRESS_SOURCE = "We found your address on your company's public website.";
const REWARD =
  "If you complete the interview, we add 3 free report credits to your ebatt.ai account.";
const POSTAL_ADDRESS = "eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand.";

/** Reverses escapeHtml's five entities; the ampersand must be first so `&amp;#39;` round-trips. */
const decodeHtmlEntities = (value: string): string => value
  .replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&quot;/g, "\"")
  .replace(/&#39;/g, "'");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("invitation-email (EBATT-707)", () => {
  it("1a: pins invitation@1's subject and four sentences byte-for-byte (T1)", () => {
    const message = buildInvitationMessage(claimedInvitation("Ada"), "invitation@1");
    expect(INTERVIEW_INVITATION_WORDINGS["invitation@1"])
      .toEqual({ version: "invitation@1", legalStatus: "draft" });
    expect(message.subject).toBe("eBatt Limited: an invitation to answer some questions");
    expect(message.text, "new wording needs a new wording version AND a bump of the active " +
      "consent-text version, which un-confirms every gate; wording is never edited in place.")
      .toBe(BASE_PARAGRAPHS.join("\n\n"));
    expect(message.text).not.toContain(ADDRESS_SOURCE);
    expect(message.text).not.toContain(REWARD);
    expect(message.text).not.toContain(POSTAL_ADDRESS);
  });

  it("1b: invitation@2 is the approved default with six paragraphs (T2)", () => {
    const message = buildInvitationMessage(claimedInvitation("Ada"));
    expect(INTERVIEW_INVITATION_WORDING)
      .toEqual({ version: "invitation@2", legalStatus: "approved" });
    expect(INTERVIEW_INVITATION_WORDINGS["invitation@2"])
      .toEqual({ version: "invitation@2", legalStatus: "approved" });
    expect(message.subject).toBe("eBatt Limited: an invitation to answer some questions");
    expect(message.text).toBe([
      ...BASE_PARAGRAPHS,
      `${ADDRESS_SOURCE} ${REWARD}`,
      POSTAL_ADDRESS,
    ].join("\n\n"));
  });

  it("2: one URL and no token, the reopen sentence, escaped name, null greeting (case 12)", () => {
    const message = buildInvitationMessage(claimedInvitation("Ada"));

    // Text half: unchanged plain-text contract, two literal occurrences, no token.
    expect(message.text).toContain("eBatt Limited");
    expect(message.text).toContain("open https://ebatt.ai/interview again");
    const textUrls = message.text.match(/https?:\/\/[^\s"<]+/g) ?? [];
    expect(textUrls).toHaveLength(2);
    expect(textUrls.every((url) => url === INTERVIEW_URL)).toBe(true);
    expect(textUrls.some((url) => url.includes("?"))).toBe(false);
    expect(message.text.toLowerCase()).not.toContain("token");

    // HTML half: exactly two anchors, each href and visible text the INTERVIEW_URL constant.
    const anchors = [...message.html.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)];
    expect(anchors).toHaveLength(2);
    for (const [, href, visible] of anchors) {
      expect(href).toBe(INTERVIEW_URL);
      expect(visible).toBe(INTERVIEW_URL);
      expect(href).not.toContain("?");
    }
    expect(message.html).toContain("eBatt Limited");
    expect(message.html.toLowerCase()).not.toContain("token");

    // Visible-text identity: stripping the anchor tags and decoding entities leaves the plain-text
    // paragraphs unchanged. invitation@2's "company's" is written as `&#39;` by escapeHtml.
    const visible = [...message.html.matchAll(/<p>([\s\S]*?)<\/p>/g)]
      .map(([, inner]) => decodeHtmlEntities(inner.replace(/<a href="[^"]+">([^<]+)<\/a>/g, "$1")));
    expect(visible).toEqual(message.text.split("\n\n"));

    const escaped = buildInvitationMessage(claimedInvitation("<b>x</b>"));
    expect(escaped.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(escaped.html).not.toContain("<b>x</b>");

    const anonymous = buildInvitationMessage(claimedInvitation(null));
    expect(anonymous.text.startsWith("Hello,")).toBe(true);
    expect(anonymous.html).toContain("<p>Hello,</p>");
  });

  it("3: a missing key answers false without calling fetch (case 13)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(sendInterviewInvitationEmail(
      claimedInvitation("Ada"), { apiKey: undefined, fromEmail: "from@ebatt.ai" },
    )).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("4: the Resend request carries Idempotency-Key = the invitation id only (A3(i))", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    await expect(sendInterviewInvitationEmail(claimedInvitation("Ada"), SENDER)).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("interview-invitation/iinv_email_1");
    expect(headers["Idempotency-Key"]).not.toContain("1/1");
    const body = JSON.parse((init as RequestInit).body as string) as Record<string, unknown>;
    expect(body.from).toBe("eBatt Limited <contact@ebatt.ai>");
    expect(body.to).toBe("ada@example.com");
    expect(body.subject).toBe("eBatt Limited: an invitation to answer some questions");
    expect(body.text).toContain(ADDRESS_SOURCE);
    expect(body.text).toContain(REWARD);
    expect(body.text).toContain(POSTAL_ADDRESS);
  });

  it("9: a loopback apiBase sends the invitation to the capture server (EBATT-733)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));
    await expect(sendInterviewInvitationEmail(claimedInvitation("Ada"), {
      apiKey: "test-key", apiBase: "http://127.0.0.1:4010", fromEmail: "from@ebatt.ai",
    })).resolves.toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:4010/emails");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("interview-invitation/iinv_email_1");
  });
});
