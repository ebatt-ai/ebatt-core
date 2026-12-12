/**
 * EBATT-BUGFIX-2687 §8.A runtime acceptance, browser-free: sign-up accepts the new
 * optional `marketing_consent` field without changing the route's behaviour, and
 * refuses a non-boolean value as a validation error.
 *
 *   RA-2687a  POST /api/auth/signup WITHOUT `marketing_consent` → HTTP 400 (never
 *             500) and NOT `error: "Validation failed"` — the field is optional and
 *             the request reaches the sign-up path.
 *   RA-2687b  Same body WITH `marketing_consent: true` → HTTP 400 (never 500), also
 *             not a validation error — the new field is inert to normal sign-up.
 *   RA-2687c  Same body with `marketing_consent: "yes"` → HTTP 400,
 *             `error === "Validation failed"`, and `details[0].path` names
 *             `marketing_consent` — a non-boolean is refused.
 *
 * The body is schema-valid but uses a disposable domain (@mailinator.com), which
 * `signupUser` refuses before any DB write or email, so the probe needs no seed and
 * creates no account. A distinct `cf-connecting-ip` per request keeps the in-memory
 * 5/hour sign-up limiter deterministic across retries.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-bugfix-2687-signup-marketing-consent.ts
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { TERMS_VERSION } from "../src/lib/legal/versions";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/auth/signup`;

const HTTP_BAD_REQUEST = 400;
const VALIDATION_FAILED = "Validation failed";

interface Reply {
  status: number;
  text: string;
}

interface Envelope {
  success?: boolean;
  error?: string;
  details?: Array<{ path?: unknown[]; message?: string }>;
}

/** The sign-up body, schema-valid but on a disposable domain (refused before any write). */
function signupBody(tag: string): Record<string, unknown> {
  return {
    email: `probe-2687-${tag}@mailinator.com`,
    first_name: "Probe",
    last_name: "Consent",
    company_name: "Probe Co",
    consent: true,
    terms_accepted: true,
    terms_version: TERMS_VERSION,
  };
}

/** One sign-up POST with its own client IP; no retries (the request records a limiter hit). */
async function postSignup(
  body: Record<string, unknown>,
  ipLastOctet: number,
): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": `203.0.113.${ipLastOctet}`,
      },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-BUGFIX-2687 POST api/auth/signup" },
  );
  return { status: res.status, text: res.text };
}

/** The envelope, or the reason it cannot be read (never a body dump). */
function envelopeOf(reply: Reply): Envelope | string {
  try {
    const parsed = JSON.parse(reply.text) as unknown;
    if (typeof parsed !== "object" || parsed === null) return "body is not a JSON object";
    return parsed as Envelope;
  } catch {
    return "body is not JSON";
  }
}

/** A leg's verdict: null on success, else the reason it failed. */
function verdictFor(reply: Reply, expectValidationError: boolean): LegVerdict {
  if (reply.status !== HTTP_BAD_REQUEST) {
    return `expected ${HTTP_BAD_REQUEST}, got ${reply.status}`;
  }
  const env = envelopeOf(reply);
  if (typeof env === "string") return env;
  const isValidationError = env.error === VALIDATION_FAILED;
  if (expectValidationError && !isValidationError) {
    return `expected "${VALIDATION_FAILED}", got ${JSON.stringify(env.error)}`;
  }
  if (!expectValidationError && isValidationError) {
    return "the optional field was treated as a validation error";
  }
  return null;
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-BUGFIX-2687 signup marketing consent");

  await probe.leg("2687a", async () => {
    const reply = await postSignup(signupBody("a"), 11);
    return verdictFor(reply, false);
  });

  await probe.leg("2687b", async () => {
    const reply = await postSignup(
      { ...signupBody("b"), marketing_consent: true },
      12,
    );
    return verdictFor(reply, false);
  });

  await probe.leg("2687c", async () => {
    const reply = await postSignup(
      { ...signupBody("c"), marketing_consent: "yes" },
      13,
    );
    const verdict = verdictFor(reply, true);
    if (verdict !== null) return verdict;
    const env = envelopeOf(reply);
    if (typeof env === "string") return env;
    const path = env.details?.[0]?.path;
    if (!Array.isArray(path) || !path.includes("marketing_consent")) {
      return `details[0].path does not name marketing_consent: ${JSON.stringify(path)}`;
    }
    return null;
  });

  probe.finish();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
