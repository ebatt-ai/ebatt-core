/**
 * EBATT-733 Sprint 1: the loopback-only `apiBase` test seam on `sendResendEmail`.
 *
 * The real sender runs with `fetch` as the only boundary, spied (the same pattern as
 * invitation-email.test.ts:83). The expected headers and body are literals of the pre-change
 * request, written out here rather than derived from the module: they are the production contract
 * the seam must leave untouched.
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { resendEmailsUrl, sendResendEmail } from "@/lib/comms/resend";

const RESEND_URL = "https://api.resend.com/emails";
const KEY = "test-key";
const IDEMPOTENCY_KEY = "interview-invitation/iinv_1";

const PARAMS = {
  apiKey: KEY,
  from: "from@ebatt.ai",
  to: "ada@example.com",
  subject: "Subject line",
  text: "Plain body",
  html: "<p>HTML body</p>",
  idempotencyKey: IDEMPOTENCY_KEY,
};

/** The request the sender made before this sprint: nothing about it may move. */
const EXPECTED_HEADERS = {
  Authorization: `Bearer ${KEY}`,
  "Content-Type": "application/json",
  "Idempotency-Key": IDEMPOTENCY_KEY,
};

const EXPECTED_BODY = {
  from: "from@ebatt.ai",
  to: "ada@example.com",
  subject: "Subject line",
  text: "Plain body",
  html: "<p>HTML body</p>",
};

const okResponse = (): Response => new Response(null, { status: 200 });

afterEach(() => {
  vi.restoreAllMocks();
});

function spyFetch(): MockInstance<typeof globalThis.fetch> {
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse());
}

/** The one request the sender made, as a URL and its init. */
function onlyCall(spy: MockInstance<typeof globalThis.fetch>): { url: string; init: RequestInit } {
  expect(spy).toHaveBeenCalledTimes(1);
  const [url, init] = spy.mock.calls[0];
  return { url: String(url), init: init as RequestInit };
}

describe("resendEmailsUrl (EBATT-733)", () => {
  it("1: without apiBase the emails endpoint is Resend's", () => {
    expect(resendEmailsUrl(undefined)).toBe(RESEND_URL);
  });

  it("3: 127.0.0.1 with a port and localhost without one are honoured", () => {
    expect(resendEmailsUrl("http://127.0.0.1:4010")).toBe("http://127.0.0.1:4010/emails");
    expect(resendEmailsUrl("http://localhost")).toBe("http://localhost/emails");
  });

  it("4: a non-local apiBase is ignored", () => {
    expect(resendEmailsUrl("http://example.com:4010")).toBe(RESEND_URL);
  });

  it("5: https loopback origins are never honoured", () => {
    expect(resendEmailsUrl("https://localhost:4010")).toBe(RESEND_URL);
    expect(resendEmailsUrl("https://127.0.0.1:4010")).toBe(RESEND_URL);
  });

  it.each([
    "http://localhost.evil.example",
    "http://localhost:4010@evil.example",
    "http://127.0.0.1:4010/emails",
    "http://localhost:4010/",
    "http://LOCALHOST:4010",
    "",
  ])("6: the look-alike %j is ignored", (apiBase) => {
    expect(resendEmailsUrl(apiBase)).toBe(RESEND_URL);
  });
});

describe("sendResendEmail (EBATT-733)", () => {
  it("1: a send without apiBase posts the unchanged Resend request", async () => {
    const spy = spyFetch();
    await expect(sendResendEmail(PARAMS)).resolves.toBe(true);
    const { url, init } = onlyCall(spy);
    expect(url).toBe(RESEND_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual(EXPECTED_HEADERS);
    expect(JSON.parse(String(init.body))).toEqual(EXPECTED_BODY);
  });

  it("2: a loopback apiBase replaces only the origin", async () => {
    const spy = spyFetch();
    await expect(sendResendEmail({ ...PARAMS, apiBase: "http://localhost:4010" })).resolves.toBe(true);
    const { url, init } = onlyCall(spy);
    expect(url).toBe("http://localhost:4010/emails");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual(EXPECTED_HEADERS);
    expect(JSON.parse(String(init.body))).toEqual(EXPECTED_BODY);
  });

  it("6: a look-alike apiBase reaches the real Resend endpoint", async () => {
    const spy = spyFetch();
    await expect(
      sendResendEmail({ ...PARAMS, apiBase: "http://localhost:4010@evil.example" }),
    ).resolves.toBe(true);
    expect(onlyCall(spy).url).toBe(RESEND_URL);
  });

  it("7: a missing key answers false without calling fetch, even with a loopback apiBase", async () => {
    const spy = spyFetch();
    await expect(
      sendResendEmail({ ...PARAMS, apiKey: "", apiBase: "http://127.0.0.1:4010" }),
    ).resolves.toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });

  it("8: a loopback 500 and a rejected fetch both answer false and never throw", async () => {
    const spy = spyFetch();
    spy.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await expect(sendResendEmail({ ...PARAMS, apiBase: "http://127.0.0.1:4010" })).resolves.toBe(false);

    spy.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await expect(sendResendEmail({ ...PARAMS, apiBase: "http://127.0.0.1:4010" })).resolves.toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
