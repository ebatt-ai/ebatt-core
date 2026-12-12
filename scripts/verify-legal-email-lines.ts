/**
 * EBATT-872 §8.A Runtime Acceptance — the invitation and transmittal builders carry the
 * privacy-source line (PRD L3, IPP 3A) and the fixed URL resolves to the published policy.
 *
 * WHY. The unit suites import the builders in vitest. Only a preview run exercises the shipped
 * modules through `tsx` against the real tree, and only a live GET proves `https://ebatt.ai/privacy`
 * is served. The preview's Resend key is a dummy and delivery is out of scope, so legs a-c run the
 * real builders with `globalThis.fetch` stubbed — no mail is sent.
 *
 * Legs (browser-free; no seed, no D1 write, no R2/KV, no authenticated request; never self-skips):
 *   RA-872a  sendInvitationEmail(orgName = "Kereru Power") with stubbed fetch → true, one payload,
 *            its text carries the exact invitation line.
 *   RA-872b  the html of the payload captured in RA-872a carries the exact escaped paragraph.
 *   RA-872c  dispatchTransmittalEmail with one EMAIL recipient, a stub D1 and stubbed fetch →
 *            status sent, one payload, its text carries the exact transmittal line.
 *   RA-872d  anonymous GET /privacy on the preview → 200 and the body names eBatt Limited.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- legal-email-lines
 */
import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import type { TenantConfig } from "../src/lib/api/tenant";
import { sendInvitationEmail } from "../src/lib/orgs/invitation-email";
import { dispatchTransmittalEmail } from "../src/lib/comms/email-dispatch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PRIVACY_URL = "https://ebatt.ai/privacy";
const ORG_NAME = "Kereru Power";
const INVITATION_LINE =
  `${ORG_NAME} gave us your email address to send you this. How we handle it: ${PRIVACY_URL}`;
const TRANSMITTAL_LINE =
  `An eBatt.ai user gave us your email address to send you this. How we handle it: ${PRIVACY_URL}`;

interface ResendPayload { text?: string; html?: string; }
const sent: ResendPayload[] = [];

const TENANT: TenantConfig = {
  id: "kereru", name: "Kereru Power", domain: "kereru.example",
  displayName: "Kereru Power", fromEmail: "Kereru Power <reports@ebatt.ai>",
  replyToEmail: "sales@kereru.example", corsOrigin: "https://kereru.example",
  cookieDomain: "kereru.example", stripeProductPrefix: "Kereru", sourceSite: "kereru.example",
};

/** The only D1 surface dispatchTransmittalEmail touches: prepare().bind().run(). */
const DB = {
  prepare: () => ({
    bind: () => ({ run: async () => ({ success: true, meta: { changes: 1 } }) }),
  }),
};

const realFetch = globalThis.fetch;
globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
  sent.push(JSON.parse(String(init?.body)) as ResendPayload);
  return new Response(JSON.stringify({ id: "msg_probe" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

const probe = createProbe("EBATT-872");

async function main(): Promise<void> {
  try {
    await probe.leg("872a", async () => {
      sent.length = 0;
      const ok = await sendInvitationEmail({
        apiKey: "probe-key", tenant: TENANT, orgName: ORG_NAME,
        email: "invitee@example.test", expiresAt: "2026-12-31 00:00:00",
      });
      if (!ok || sent.length !== 1) return `the invitation builder sent ${sent.length} (ok=${ok})`;
      return sent[0].text?.includes(INVITATION_LINE)
        ? null
        : "the invitation text lacks the exact privacy-source line";
    });

    await probe.leg("872b", async () => {
      const html = sent[0]?.html ?? "";
      return html.includes(`<p>${INVITATION_LINE}</p>`)
        ? null
        : "the invitation HTML lacks the exact privacy-source paragraph";
    });

    await probe.leg("872c", async () => {
      sent.length = 0;
      const result = await dispatchTransmittalEmail(DB as never, {
        transmittalId: "tx-probe", transmittalNo: "T-PROBE", subject: "Probe",
        purposeCode: "IFR",
        recipients: [{ recipientId: "r-1", partyId: "eng@example.test", deliveryMethod: "EMAIL" }],
        tokenSecret: "probe-secret-at-least-32-bytes-long-000", // gitleaks:allow — a fixture, not a credential
        resendApiKey: "probe-key", baseUrl: "https://ebatt.ai",
      });
      if (result.results[0]?.status !== "sent" || sent.length !== 1) {
        return `the transmittal builder sent ${sent.length} with status ${result.results[0]?.status}`;
      }
      return sent[0].text?.includes(TRANSMITTAL_LINE)
        ? null
        : "the transmittal text lacks the exact privacy-source line";
    });
  } finally {
    globalThis.fetch = realFetch;
  }

  await probe.leg("872d", async () => {
    const res = await probeFetch(
      `${BASE_URL}/privacy`,
      { headers: {}, redirect: "manual" },
      { retries: 0, label: "EBATT-872 GET /privacy" },
    );
    if (res.status !== 200) return `GET /privacy → ${res.status}`;
    return res.text.includes("eBatt Limited")
      ? null
      : "the served /privacy body does not name eBatt Limited";
  });

  probe.finish();
}

void main();
