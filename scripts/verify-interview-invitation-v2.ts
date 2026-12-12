/**
 * EBATT-858 §8.A Runtime Acceptance — invitation@2 wording and the contact@ebatt.ai sender.
 *
 * Browser-free, preview-free and D1-free: it builds the real message through
 * `buildInvitationMessage`, calls the real `sendInterviewInvitationEmail`, and captures the actual
 * Resend HTTP request on an ephemeral `127.0.0.1` port (port 0, so it cannot collide with the e2e
 * capture server on 4010). No real key, no network beyond loopback, no seed or cleanup.
 *
 * Legs (each prints `PASS  RA-858x` / `FAIL  RA-858x`; exit 1 on any FAIL or zero legs):
 *   RA-858a  the published versions and the literal From: invitation@1 is draft, invitation@2 is
 *            approved and the default, and INTERVIEW_INVITATION_FROM is the approved literal.
 *   RA-858b  invitation@1 is unchanged: the explicit build equals the old four-paragraph text and
 *            carries none of the new strings.
 *   RA-858c  invitation@2 is the new wording: unchanged subject, address source, reward and postal
 *            address, exactly two INTERVIEW_URL occurrences, no query string and no token.
 *   RA-858d  the real request: one POST /emails whose from/to/subject/text and Idempotency-Key are
 *            the production values.
 *
 * Does NOT prove Resend's acceptance of contact@ebatt.ai (the owner's live send, SPEC §9).
 *
 * Run: npx tsx scripts/verify-interview-invitation-v2.ts
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  INTERVIEW_INVITATION_WORDING, INTERVIEW_INVITATION_WORDINGS, INTERVIEW_URL,
  buildInvitationMessage, sendInterviewInvitationEmail,
} from "../src/lib/interviews/invitation-email";
import {
  INTERVIEW_INVITATION_FROM, type ClaimedInvitation,
} from "../src/lib/interviews/invitation-send";

export {};

const SUBJECT = "eBatt Limited: an invitation to answer some questions";
const FROM_LITERAL = "eBatt Limited <contact@ebatt.ai>";
const INVITATION_ID = "iinv_ra858_1";
const INVITATION_EMAIL = "ra858@e2e.invalid";
const CAPTURE_TIMEOUT_MS = 10_000;

const ADDRESS_SOURCE = "We found your address on your company's public website.";
const REWARD =
  "If you complete the interview, we add 3 free report credits to your ebatt.ai account.";
const POSTAL_ADDRESS = "eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand.";

const BASE_PARAGRAPHS = [
  "Hello Ada,",
  "eBatt Limited, the company behind ebatt.ai, would like to ask you some questions about how " +
    "your business works with batteries, its suppliers and its customers. Your answers help us " +
    "decide what ebatt.ai should do. Taking part is optional.",
  `To start, open ${INTERVIEW_URL} and sign in, or create an account, with this email address.`,
  `If you create an account, confirm your email address and then open ${INTERVIEW_URL} again. ` +
    "The confirmation link may open in a different browser, which does not bring you back to the questions.",
];

/** The A4 scan excludes scripts/, so the test-only brand cast is allowed here. */
const claimed = {
  id: INVITATION_ID,
  email: INVITATION_EMAIL,
  personName: "Ada",
  sendAttempt: 1,
  gateConfirmationId: "igc_ra858",
} as unknown as ClaimedInvitation;

interface CapturedRequest {
  method: string;
  url: string;
  idempotencyKey: string | null;
  body: Record<string, unknown> | null;
}

/** Throws on a failed assertion; `probe.leg` turns it into a FAIL of that leg. */
function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function parseBody(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function record(captured: CapturedRequest[], request: IncomingMessage, raw: string): void {
  const key = request.headers["idempotency-key"];
  captured.push({
    method: request.method ?? "",
    url: request.url ?? "",
    idempotencyKey: typeof key === "string" ? key : null,
    body: parseBody(raw),
  });
}

function startCapture(captured: CapturedRequest[]): ReturnType<typeof createServer> {
  return createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      record(captured, request, Buffer.concat(chunks).toString("utf8"));
      response.writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ id: "ra858-captured" }));
    });
  });
}

function listen(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
}

function portOf(server: ReturnType<typeof createServer>): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("capture server has no TCP address");
  }
  return address.port;
}

function close(server: ReturnType<typeof createServer>): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

/** Polls until the handler recorded a request, or the timeout elapses (the leg then fails). */
async function waitForCapture(captured: CapturedRequest[], timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (captured.length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function textUrls(text: string): string[] {
  return text.match(/https?:\/\/[^\s"<]+/g) ?? [];
}

function legA(): LegVerdict {
  assert(
    JSON.stringify(INTERVIEW_INVITATION_WORDINGS["invitation@1"])
      === JSON.stringify({ version: "invitation@1", legalStatus: "draft" }),
    "invitation@1 is not { version: invitation@1, legalStatus: draft }",
  );
  assert(
    JSON.stringify(INTERVIEW_INVITATION_WORDINGS["invitation@2"])
      === JSON.stringify({ version: "invitation@2", legalStatus: "approved" }),
    "invitation@2 is not { version: invitation@2, legalStatus: approved }",
  );
  assert(INTERVIEW_INVITATION_WORDING.version === "invitation@2",
    "the default wording is not invitation@2");
  assert(INTERVIEW_INVITATION_FROM === FROM_LITERAL,
    `INTERVIEW_INVITATION_FROM is ${JSON.stringify(INTERVIEW_INVITATION_FROM)}`);
  return null;
}

function legB(): LegVerdict {
  const text = buildInvitationMessage(claimed, "invitation@1").text;
  assert(text === BASE_PARAGRAPHS.join("\n\n"), "invitation@1 text no longer matches the old pin");
  assert(!text.includes(ADDRESS_SOURCE), "invitation@1 carries the address-source sentence");
  assert(!text.includes(REWARD), "invitation@1 carries the reward sentence");
  assert(!text.includes(POSTAL_ADDRESS), "invitation@1 carries the postal address");
  return null;
}

function legC(): LegVerdict {
  const message = buildInvitationMessage(claimed);
  assert(message.subject === SUBJECT, `subject changed: ${message.subject}`);
  assert(message.text.includes(ADDRESS_SOURCE), "address-source sentence missing");
  assert(message.text.includes(REWARD), "reward sentence missing");
  assert(message.text.includes(POSTAL_ADDRESS), "postal address missing");
  const urls = textUrls(message.text);
  assert(urls.length === 2, `expected 2 URLs, found ${urls.length}`);
  assert(urls.every((url) => url === INTERVIEW_URL), "a URL is not INTERVIEW_URL");
  assert(!urls.some((url) => url.includes("?")), "a URL has a query string");
  assert(!message.text.toLowerCase().includes("token"), "the text mentions a token");
  return null;
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-858");
  const captured: CapturedRequest[] = [];
  const server = startCapture(captured);
  try {
    await listen(server);
    const apiBase = `http://127.0.0.1:${portOf(server)}`;
    // Bound the readiness check with the shared helper (the guard's HTTP-surface rule); clear the
    // recorded health request so 858d sees exactly the send.
    const health = await probeFetch(`${apiBase}/__health`, {}, {
      timeoutMs: 5_000, label: "EBATT-858 capture server",
    });
    assert(health.status === 200, `capture server health is ${health.status}`);
    captured.length = 0;

    await probe.leg("858a", () => Promise.resolve(legA()));
    await probe.leg("858b", () => Promise.resolve(legB()));
    await probe.leg("858c", () => Promise.resolve(legC()));

    await probe.leg("858d", async () => {
      const sent = await sendInterviewInvitationEmail(claimed, {
        apiKey: "test-dummy", apiBase, fromEmail: INTERVIEW_INVITATION_FROM,
      });
      await waitForCapture(captured, CAPTURE_TIMEOUT_MS);
      assert(sent, "sendInterviewInvitationEmail resolved false");
      assert(captured.length === 1, `expected 1 captured request, found ${captured.length}`);
      const [request] = captured;
      assert(request.method === "POST", `method is ${request.method}`);
      assert(request.url === "/emails", `path is ${request.url}`);
      assert(request.idempotencyKey === `interview-invitation/${INVITATION_ID}`,
        `Idempotency-Key is ${JSON.stringify(request.idempotencyKey)}`);
      const body = request.body;
      assert(body !== null, "captured body did not parse as JSON");
      assert(body.from === INTERVIEW_INVITATION_FROM,
        `from is ${JSON.stringify(body.from)}`);
      assert(body.to === INVITATION_EMAIL, `to is ${JSON.stringify(body.to)}`);
      assert(body.subject === SUBJECT, `subject is ${JSON.stringify(body.subject)}`);
      const text = typeof body.text === "string" ? body.text : "";
      assert(text.includes(ADDRESS_SOURCE), "request text lacks the address-source sentence");
      assert(text.includes(REWARD), "request text lacks the reward sentence");
      assert(text.includes(POSTAL_ADDRESS), "request text lacks the postal address");
      return null;
    });
  } catch (error) {
    probe.fail("858-setup", errorText(error));
  } finally {
    try {
      await close(server);
    } catch (error) {
      console.error(`EBATT-858: capture server did not close: ${errorText(error)}`);
    }
    probe.finish();
  }
}

if (process.argv[1]?.endsWith("verify-interview-invitation-v2.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-858 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
