/**
 * EBATT-798 Sprint 2: the vendor message, the send loop and the operator alert.
 *
 * `globalThis.fetch` is the only boundary (the pattern of src/__tests__/comms/resend.test.ts):
 * every case spies on it and answers with a Response, so no case can reach the network. Fixture
 * addresses end `@ebatt798.invalid` (EBATT-798 A4).
 *
 * Proves: one POST per address with the configured from/subject/text/html, the loopback `apiBase`
 * seam, one idempotency key per address, the manufacturer count on partial failure, the single
 * operator alert (configured and fallback recipient), the empty list, a rejected fetch, HTML
 * escaping, and the per-arm portal link with no buyer address in either body.
 * Does NOT prove: the route wiring (Sprint 3) or real Resend delivery (spec §9).
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  armOf,
  buildVendorRfqEmail,
  notifyRfqRecipients,
  type VendorNotifyOptions,
} from "@/lib/quotes/vendor-notify";
import type { RfqNotificationTargets, RfqRecipientAddress } from "@/lib/quotes/rfq-recipients";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";

const RFQ_ID = "qr_ebatt798";
const TITLE = "48 V VRLA battery bank for a substation";
const ADMIN = "ops@ebatt798.invalid";
const KEY = "test-key";
const MANUFACTURER_URL = `https://ebatt.ai/manufacturer/portal/rfq/${RFQ_ID}`;
const SELLER_URL = `https://ebatt.ai/seller/rfqs/${RFQ_ID}/quote`;

const MANUFACTURER_ADDRESS: RfqRecipientAddress = {
  email: "ada@ebatt798.invalid",
  manufacturerId: 7,
};
const SECOND_LOGIN: RfqRecipientAddress = {
  email: "grace@ebatt798.invalid",
  manufacturerId: 7,
};
const INVITED_ORG_OWNER: RfqRecipientAddress = {
  email: "owner@ebatt798.invalid",
  manufacturerId: null,
};

interface BuyerFields {
  buyerName: string | null;
  buyerCompany: string | null;
}

const NO_BUYER: BuyerFields = { buyerName: null, buyerCompany: null };

const targets = (
  recipients: RfqRecipientAddress[],
  title = TITLE,
  buyer: BuyerFields = NO_BUYER,
): RfqNotificationTargets => ({
  rfqId: RFQ_ID,
  title,
  deliveryCountry: "NZ",
  buyerName: buyer.buyerName,
  buyerCompany: buyer.buyerCompany,
  recipients,
});

const options = (overrides: Partial<VendorNotifyOptions> = {}): VendorNotifyOptions => ({
  apiKey: KEY,
  adminRecipient: ADMIN,
  ...overrides,
});

const response = (status = 200): Response => new Response(null, { status });

/** Answer each fetch in order; a later call than the plan fails (no real fetch either way). */
function stubFetch(plan: Array<number | Error>): MockInstance<typeof globalThis.fetch> {
  const spy = vi.spyOn(globalThis, "fetch");
  // M1: a case that overruns its queue must fail here, never reach the real network.
  spy.mockRejectedValue(new Error("unplanned fetch"));
  for (const step of plan) {
    if (step instanceof Error) spy.mockRejectedValueOnce(step);
    else spy.mockResolvedValueOnce(response(step));
  }
  return spy;
}

interface SentBody {
  to: string;
  from: string;
  subject: string;
  text?: string;
  html?: string;
}

interface SentRequest {
  url: string;
  headers: Record<string, string>;
  body: SentBody;
}

function sentRequests(spy: MockInstance<typeof globalThis.fetch>): SentRequest[] {
  return spy.mock.calls.map(([input, init]) => {
    const request = init as RequestInit;
    return {
      url: String(input),
      headers: request.headers as Record<string, string>,
      body: JSON.parse(String(request.body)) as SentBody,
    };
  });
}

const toAddresses = (requests: SentRequest[]): string[] => requests.map((r) => r.body.to);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("armOf (EBATT-798 A3)", () => {
  it("maps a null manufacturer id to the invited-org arm and an id to the manufacturer arm", () => {
    expect(armOf(MANUFACTURER_ADDRESS)).toBe("manufacturer");
    expect(armOf(INVITED_ORG_OWNER)).toBe("invited_org");
  });
});

describe("buildVendorRfqEmail — buyer identity (EBATT-866 Sprint 2)", () => {
  const BUYER = { buyerName: "Ada Lovelace", buyerCompany: "Analytical Engines Ltd" };

  it("E1: the subject names the buyer, and stays unchanged when no name is stored", () => {
    const named = buildVendorRfqEmail(targets([MANUFACTURER_ADDRESS], TITLE, BUYER), "manufacturer");
    const legacy = buildVendorRfqEmail(targets([MANUFACTURER_ADDRESS]), "manufacturer");

    expect(named.subject).toBe(`New battery RFQ from Ada Lovelace: ${TITLE}`);
    expect(named.subject).toContain("from Ada Lovelace");
    expect(legacy.subject).toBe(`New battery RFQ: ${TITLE}`);
  });

  it("E2: both bodies carry the name and company and no address", () => {
    const message = buildVendorRfqEmail(targets([MANUFACTURER_ADDRESS], TITLE, BUYER), "manufacturer");

    expect(message.text).toContain("Buyer: Ada Lovelace (Analytical Engines Ltd)");
    expect(message.html).toContain("Ada Lovelace");
    expect(message.html).toContain("Analytical Engines Ltd");
    expect(message.text).not.toMatch(/\S+@\S+/);
    expect(message.html).not.toMatch(/\S+@\S+/);
  });

  it("E3: strips CR/LF from the name used in the subject", () => {
    const message = buildVendorRfqEmail(
      targets([MANUFACTURER_ADDRESS], TITLE, {
        buyerName: "Ada\r\nLovelace",
        buyerCompany: null,
      }),
      "manufacturer",
    );

    expect(message.subject).not.toMatch(/[\r\n]/);
    expect(message.subject).toContain("from Ada Lovelace:");
  });

  it("E4: HTML-escapes both values while the text body keeps them literal", () => {
    const message = buildVendorRfqEmail(
      targets([MANUFACTURER_ADDRESS], TITLE, {
        buyerName: "Ada <Lovelace>",
        buyerCompany: "Analytical & Engines",
      }),
      "manufacturer",
    );

    expect(message.text).toContain("Buyer: Ada <Lovelace> (Analytical & Engines)");
    expect(message.html).toContain("Ada &lt;Lovelace&gt;");
    expect(message.html).toContain("Analytical &amp; Engines");
    expect(message.html).not.toContain("Ada <Lovelace>");
  });

  it("E5: a null name renders the legacy line in both bodies", () => {
    const message = buildVendorRfqEmail(targets([MANUFACTURER_ADDRESS]), "manufacturer");

    expect(message.text).toContain("Buyer: Name not given");
    expect(message.html).toContain("<strong>Buyer:</strong> Name not given<br>");
  });
});

describe("notifyRfqRecipients (EBATT-798 Sprint 2)", () => {
  it("1: POSTs once per recipient with the from, subject and both bodies", async () => {
    const spy = stubFetch([200, 200]);
    const outcome = await notifyRfqRecipients(
      targets([MANUFACTURER_ADDRESS, INVITED_ORG_OWNER]),
      options(),
    );

    const requests = sentRequests(spy);
    expect(requests).toHaveLength(2);
    expect(requests.map((r) => r.url)).toEqual([
      "https://api.resend.com/emails",
      "https://api.resend.com/emails",
    ]);
    expect(toAddresses(requests)).toEqual([MANUFACTURER_ADDRESS.email, INVITED_ORG_OWNER.email]);
    for (const request of requests) {
      expect(request.body.from).toBe(PLATFORM_CONFIG.fromEmail);
      expect(request.body.subject).toBe(`New battery RFQ: ${TITLE}`);
      expect(request.body.text).toContain(`RFQ: ${TITLE}`);
      expect(request.body.html).toContain(`RFQ:</strong> ${TITLE}`);
    }
    expect(outcome).toEqual({ sentCount: 2, manufacturersNotified: 1, operatorAlerted: false });
  });

  it("2: passes apiBase into the URL and omits the seam when unset", async () => {
    const spy = stubFetch([200, 200]);
    await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS]), options({ apiBase: "http://127.0.0.1:4010" }));
    await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS]), options());

    expect(sentRequests(spy).map((r) => r.url)).toEqual([
      "http://127.0.0.1:4010/emails",
      "https://api.resend.com/emails",
    ]);
  });

  it("3: sets one distinct Idempotency-Key per address, derived from the RFQ id and the address", async () => {
    const spy = stubFetch([200, 200]);
    await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS, SECOND_LOGIN]), options());

    const requests = sentRequests(spy);
    const keys = requests.map((r) => r.headers["Idempotency-Key"]);
    expect(keys).toEqual([
      `rfq-submit/${RFQ_ID}/${MANUFACTURER_ADDRESS.email}`,
      `rfq-submit/${RFQ_ID}/${SECOND_LOGIN.email}`,
    ]);
    expect(new Set(keys).size).toBe(2);
  });

  it("4: counts one manufacturer once when two of its addresses both succeed", async () => {
    stubFetch([200, 200]);
    const outcome = await notifyRfqRecipients(
      targets([MANUFACTURER_ADDRESS, SECOND_LOGIN]),
      options(),
    );

    expect(outcome.sentCount).toBe(2);
    expect(outcome.manufacturersNotified).toBe(1);
  });

  it("5: excludes a manufacturer whose every send fails and counts one whose second address succeeds", async () => {
    stubFetch([500, 200, 500, 500]);
    const outcome = await notifyRfqRecipients(
      targets([
        MANUFACTURER_ADDRESS,
        SECOND_LOGIN,
        { email: "bob@ebatt798.invalid", manufacturerId: 9 },
        { email: "carol@ebatt798.invalid", manufacturerId: 9 },
      ]),
      options(),
    );

    expect(outcome.sentCount).toBe(1);
    expect(outcome.manufacturersNotified).toBe(1);
  });

  it("6a: alerts exactly once to CONTACT_ADMIN_RECIPIENT when every vendor send fails", async () => {
    const spy = stubFetch([500, 500, 200]);
    const outcome = await notifyRfqRecipients(
      targets([MANUFACTURER_ADDRESS, SECOND_LOGIN]),
      options(),
    );

    const requests = sentRequests(spy);
    const alerts = requests.filter((r) => r.body.to === ADMIN);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].body.subject).toContain("not emailed");
    expect(alerts[0].body.subject).toContain(TITLE);
    expect(outcome).toEqual({ sentCount: 0, manufacturersNotified: 0, operatorAlerted: true });
  });

  it("6b: falls back to hello@ebatt.ai when no admin recipient is configured", async () => {
    const spy = stubFetch([500, 200]);
    const outcome = await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS]), {
      apiKey: KEY,
    });

    expect(sentRequests(spy).at(-1)?.body.to).toBe("hello@ebatt.ai");
    expect(outcome.operatorAlerted).toBe(true);
  });

  it("7: alerts once for an empty recipient list and makes no vendor send", async () => {
    const spy = stubFetch([200]);
    const outcome = await notifyRfqRecipients(targets([]), options());

    expect(spy).toHaveBeenCalledTimes(1);
    expect(sentRequests(spy)[0].body.to).toBe(ADMIN);
    expect(outcome).toEqual({ sentCount: 0, manufacturersNotified: 0, operatorAlerted: true });
  });

  it("8: never throws when fetch rejects and reports no successful send", async () => {
    stubFetch([new Error("network down"), new Error("network down")]);
    const outcome = await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS]), options());

    expect(outcome).toEqual({ sentCount: 0, manufacturersNotified: 0, operatorAlerted: false });
  });

  it("9: escapes a <script> title in html while the text body keeps it literally", async () => {
    const spy = stubFetch([200]);
    const title = "<script>alert(1)</script> RFQ";
    await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS], title), options());

    const body = sentRequests(spy)[0].body;
    expect(body.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; RFQ");
    expect(body.html).not.toContain("<script>");
    expect(body.text).toContain("<script>alert(1)</script> RFQ");
  });

  it("10: carries title, delivery country and the per-arm link with no buyer address", async () => {
    const spy = stubFetch([200, 200]);
    await notifyRfqRecipients(targets([MANUFACTURER_ADDRESS, INVITED_ORG_OWNER]), options());

    const [manufacturer, invited] = sentRequests(spy);
    for (const request of [manufacturer, invited]) {
      expect(request.body.text).toContain(TITLE);
      expect(request.body.html).toContain(TITLE);
      expect(request.body.text).toContain("NZ");
      expect(request.body.html).toContain("NZ");
      expect(request.body.text).not.toMatch(/\S+@\S+/);
      expect(request.body.html).not.toMatch(/\S+@\S+/);
    }
    expect(manufacturer.body.text).toContain(MANUFACTURER_URL);
    expect(manufacturer.body.html).toContain(MANUFACTURER_URL);
    expect(manufacturer.body.text).not.toContain(SELLER_URL);
    expect(invited.body.text).toContain(SELLER_URL);
    expect(invited.body.html).toContain(SELLER_URL);
    expect(invited.body.text).not.toContain(MANUFACTURER_URL);
  });
});
