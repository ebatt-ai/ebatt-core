/**
 * EBATT-860 §8.A runtime acceptance, browser-free: after POST /api/contact stops
 * joining the high-intent marketing lists, the route still loads in the Worker and
 * rejects invalid input exactly as before.
 *
 * The marketing-consent and list outcome is not observable from outside without
 * creating a real ERPNext lead and Listmonk subscriber, which CI must never do; it is
 * proven at the call boundary by src/__tests__/contact-route.test.ts. What a preview
 * CAN prove is the live-Worker regression class the import removal could cause (the
 * drawings-500 shape):
 *
 *   RA-860a  POST /api/contact, malformed JSON `{` -> 400, success:false,
 *            error === "Invalid JSON payload", no `pipeline` key, Cache-Control no-store
 *   RA-860b  POST /api/contact, schema-invalid body -> 400, success:false, a non-empty
 *            error, no `pipeline` key, Cache-Control no-store
 *   RA-860c  GET /api/contact -> 405, error === "Method not allowed"
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-860-contact-report-only.ts
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, type ProbeResponse } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/contact`;
const HTTP_BAD_REQUEST = 400;
const HTTP_METHOD_NOT_ALLOWED = 405;

// RFC 5737 TEST-NET-1; a fresh last octet per run keeps the in-memory 5/hour limiter
// from accumulating across repeated runs against one preview. Two POSTs per run.
const TEST_NET_BASE = 1 + Math.floor(Math.random() * 240);
const IP_A = `192.0.2.${TEST_NET_BASE}`;
const IP_B = `192.0.2.${TEST_NET_BASE + 1}`;

// Schema-invalid on purpose: empty name, unusable email, message under 10 characters.
const BAD_CONTACT = JSON.stringify({
  name: "",
  email: "not-an-email",
  interest: "General Inquiry",
  message: "short",
});

type Envelope = { success?: unknown; error?: unknown; pipeline?: unknown };

async function post(body: string, ip: string): Promise<ProbeResponse> {
  return probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": ip },
      body,
    },
    { retries: 0, label: "EBATT-860 POST api/contact" },
  );
}

function parse(res: ProbeResponse): Envelope {
  try {
    const parsed = JSON.parse(res.text) as unknown;
    if (typeof parsed === "object" && parsed !== null) return parsed as Envelope;
    return {};
  } catch {
    return {};
  }
}

/** 400, success:false, a non-empty (optionally exact) error, no-store, and never a `pipeline` key. */
function rejected(res: ProbeResponse, exactError?: string): LegVerdict {
  const body = parse(res);
  const problems: string[] = [];
  if (res.status !== HTTP_BAD_REQUEST) problems.push(`status ${res.status}`);
  if (body.success !== false) problems.push(`success=${String(body.success)}`);
  if (typeof body.error !== "string" || body.error.length === 0) problems.push("no error string");
  if (exactError !== undefined && body.error !== exactError) {
    problems.push(`error ${JSON.stringify(body.error)}`);
  }
  if ("pipeline" in body) problems.push("pipeline present: captureLeadAsync ran");
  if (!(res.headers.get("cache-control") ?? "").includes("no-store")) {
    problems.push(`cache-control ${res.headers.get("cache-control")}`);
  }
  return problems.length === 0 ? null : problems.join("; ");
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-860 contact report-only");

  await probe.leg("860a", async () => rejected(await post("{", IP_A), "Invalid JSON payload"));
  await probe.leg("860b", async () => rejected(await post(BAD_CONTACT, IP_B)));
  await probe.leg("860c", async () => {
    const res = await probeFetch(
      ROUTE,
      { method: "GET" },
      { retries: 0, label: "EBATT-860 GET api/contact" },
    );
    const body = parse(res);
    if (res.status !== HTTP_METHOD_NOT_ALLOWED) {
      return `expected ${HTTP_METHOD_NOT_ALLOWED}, got ${res.status}`;
    }
    if (body.error !== "Method not allowed") return `error ${JSON.stringify(body.error)}`;
    return null;
  });

  probe.finish();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
