/**
 * EBATT-988 §8.A Runtime Acceptance — the visitor path without a browser.
 *
 * Run against a real Workers preview whose local D1 has the migrations applied:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-visitor-path.ts
 *
 * Legs:
 *   RA-988header      GET / is 2xx and its HTML carries href="/ai-assistant"; GET /ai-assistant is 2xx
 *                     and its HTML carries the anonymous notice and the composer's aria-label.
 *   RA-988disposable  POST /api/auth/signup with a mailinator address is 400 with eBatt's disposable
 *                     sentence, and sets no ebatt_session cookie.
 *   RA-988nouser      The refusal wrote no users row (local D1).
 *
 * Case 2 (the anon cookie) is NOT asserted here: this workflow's preview carries no
 * ANTHROPIC_API_KEY, and `.github/workflows/e2e-runtime-acceptance.yml` is not edited by this spec.
 * The browser spec `e2e/ebatt-988-visitor-path.runtime.spec.ts` is its runtime proof (EBATT-988 §7).
 *
 * The signup attempt sends its own cf-connecting-ip (TEST-NET-1) so the 5/hour/IP limiter is not
 * shared with another probe. Read-only apart from that refused attempt, which writes no row.
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const probe = createProbe("EBATT-988");

const HTTP_OK_MIN = 200;
const HTTP_OK_MAX = 299;
const HTTP_BAD_REQUEST = 400;

/** The refused address; the plan fixes it so the probe's own row check is exact. */
const DISPOSABLE_EMAIL = "ra988-disposable@mailinator.com";
const DISPOSABLE_REFUSAL = "Temporary or disposable email addresses are not allowed";

/** Probe convention: the literal, not an import, so the probe cannot pass because app code changed. */
const TERMS_VERSION = "terms@1";

/** A 2xx body fetch with the probe's bounded timeout. */
async function get(path: string): Promise<{ status: number; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "GET" },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-988 GET ${path}` },
  );
  return { status: res.status, text: res.text };
}

function is2xx(status: number): boolean {
  return status >= HTTP_OK_MIN && status <= HTTP_OK_MAX;
}

async function headerLeg(): Promise<LegVerdict> {
  const home = await get("/");
  if (!is2xx(home.status)) return `GET / returned ${home.status}`;
  if (!home.text.includes('href="/ai-assistant"')) {
    return 'GET / HTML carries no href="/ai-assistant"';
  }

  const assistant = await get("/ai-assistant");
  if (!is2xx(assistant.status)) return `GET /ai-assistant returned ${assistant.status}`;
  if (!assistant.text.includes('data-testid="anonymous-chat-notice"')) {
    return "GET /ai-assistant HTML carries no anonymous-chat-notice";
  }
  if (!assistant.text.includes('aria-label="Message Battery Assistant"')) {
    return "GET /ai-assistant HTML carries no Message Battery Assistant composer";
  }
  return null;
}

async function disposableLeg(): Promise<LegVerdict> {
  const res = await probeFetch(
    `${BASE_URL}/api/auth/signup`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "192.0.2.250",
      },
      body: JSON.stringify({
        email: DISPOSABLE_EMAIL,
        first_name: "RA",
        last_name: "Disposable",
        consent: true,
        terms_accepted: true,
        terms_version: TERMS_VERSION,
      }),
    },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-988 POST api/auth/signup" },
  );
  if (res.status !== HTTP_BAD_REQUEST) {
    return `expected ${HTTP_BAD_REQUEST}, got ${res.status}: ${res.text.slice(0, 200)}`;
  }

  let error = "";
  try {
    const parsed = JSON.parse(res.text) as { error?: unknown };
    error = typeof parsed.error === "string" ? parsed.error : "";
  } catch {
    return `body is not JSON: ${res.text.slice(0, 200)}`;
  }
  if (!error.includes(DISPOSABLE_REFUSAL)) {
    return `error does not carry the disposable sentence: ${JSON.stringify(error)}`;
  }

  const setCookie = res.headers.get("set-cookie") ?? "";
  if (setCookie.includes("ebatt_session")) {
    return "the refusal set an ebatt_session cookie";
  }
  return null;
}

async function noUserLeg(): Promise<LegVerdict> {
  const rows = runSqlite(
    `SELECT count(*) AS n FROM users WHERE email = ${sqlLit(DISPOSABLE_EMAIL)}`,
  );
  const count = Number(rows[0]?.n ?? -1);
  return count === 0 ? null : `the refused signup wrote ${count} users row(s)`;
}

async function main(): Promise<void> {
  await probe.leg("988header", headerLeg);
  await probe.leg("988disposable", disposableLeg);
  await probe.leg("988nouser", noUserLeg);
  probe.finish();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
