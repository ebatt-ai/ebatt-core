/**
 * EBATT-581 §8.A Runtime Acceptance (#1323) — the per-report Stripe checkout is gone.
 *
 * Browser-free, creates nothing. Runs against a real opennext/workerd preview
 * (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- ebatt-581-per-report-checkout-removed-runtime
 *
 * Legs:
 *   RA-581a  POST /api/checkout/create-session, body {} → 404 (base: 400).
 *   RA-581b  GET  /api/checkout/create-session → 404 (base: 405).
 *   RA-581c  POST /api/checkout/upload-pdf, multipart FormData → 409 with
 *            `x-nextjs-action-not-found: 1` and a non-JSON body (base: 400). With no
 *            route handler at the path, Next 16 renders the not-found page, reads
 *            the multipart POST as a Server Action submission and, because ebatt
 *            has no "use server" module, rejects it early (`hasServerActions()`
 *            false → `handleUnrecognizedAction`,
 *            next/dist/server/app-render/action-handler.js:64-65,416-419). The
 *            removed route's 404 is therefore shadowed for multipart; RA-581j
 *            carries it. The leg still proves no route handler answered: a live
 *            handler takes the request first and returns its JSON envelope.
 *   RA-581d  POST /api/credits/purchase, no cookie, unknown packId → 401
 *            "Authentication required", no checkoutUrl.
 *   RA-581e  The same with the leg-0300 session cookie → 400 "Invalid packId. …",
 *            no checkoutUrl.
 *   RA-581f  GET  /api/credits/purchase → 405 "Method not allowed. Use POST."
 *   RA-581g  POST /api/checkout/webhook, no stripe-signature → 400
 *            "Missing stripe-signature header" (the webhook module loads).
 *   RA-581h  GET  /api/checkout/verify → 400 "Missing session_id query parameter".
 *   RA-581i  GET  /api/checkout/verify?session_id=<not cs_> → 400 "Validation failed".
 *   RA-581j  POST /api/checkout/upload-pdf, JSON body {} → 404 (base: 400): the
 *            removed route is gone for a request Next routes normally.
 *
 * Seed dependency: RA-581e consumes E2E_SESSION_COOKIE exported by leg 0300
 * (scripts/seed-runtime-acceptance-e2e.ts). Unset → RA-581e FAILs; the probe
 * never self-skips. Run that seed first locally.
 *
 * HARD RULE — Stripe is LIVE. Never send a valid create-session body, and never
 * send a valid packId together with a session cookie: either would create a live
 * Stripe Checkout session on some tree. Every request here fails validation or
 * authentication before the route's first Stripe or R2 call, on base and on head
 * (spec §8.A "safe because" column). Every call uses `retries: 0`.
 *
 * What it does not prove: that /purchase/success answers 404 (Sprint 2), or the
 * removal of the per-report webhook and verify branches (Sprint 3). Those are
 * covered by tsc, the route table and unit tests.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

type Outcome = [boolean, string];
type Reply = { status: number; json: Record<string, unknown> | null; headers: Headers };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
/** Never a real pack: the authenticated leg must stop at the packId check, before createStripeClient. */
const UNKNOWN_PACK = "ebatt-581-not-a-pack";
/** Fails the verify route's `cs_` check before createStripeClient. */
const NOT_A_SESSION_ID = "ebatt-581-not-a-session";
const JSON_HEADERS = { "content-type": "application/json" };

const STATUS_NOT_FOUND = 404;
const STATUS_BAD_REQUEST = 400;
const STATUS_UNAUTHORIZED = 401;
const STATUS_METHOD_NOT_ALLOWED = 405;
/** Next 16's early "Server Action unavailable" status for an unrecognised action id. */
const STATUS_CONFLICT = 409;
const ACTION_NOT_FOUND_HEADER = "x-nextjs-action-not-found";

const ERR_AUTH_REQUIRED = "Authentication required";
const ERR_INVALID_PACK = /^Invalid packId\. Must be one of: single, starter, professional, enterprise$/;
const ERR_METHOD_NOT_ALLOWED = "Method not allowed. Use POST.";
const ERR_MISSING_SIGNATURE = "Missing stripe-signature header";
const ERR_MISSING_SESSION_ID = "Missing session_id query parameter";
const ERR_VALIDATION_FAILED = "Validation failed";

const CREATE_SESSION = "/api/checkout/create-session";
const UPLOAD_PDF = "/api/checkout/upload-pdf";
const CREDITS_PURCHASE = "/api/credits/purchase";
const WEBHOOK = "/api/checkout/webhook";
const VERIFY = "/api/checkout/verify";

/** One request; a redirect is reported, never followed; never retried. */
async function call(label: string, method: string, path: string, init: RequestInit = {}): Promise<Reply> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, redirect: "manual", ...init },
    { retries: 0, label: `ebatt-581 ${label}` },
  );
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(res.text) as Record<string, unknown>;
  } catch {
    // Expected for the removed routes: a 404 answers with the HTML not-found page.
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

const gone = (r: Reply): Outcome => [r.status === STATUS_NOT_FOUND, `status ${r.status}`];

/** Next's own Server Action rejection: 409, the action-not-found header, and no JSON envelope from a route. */
function actionRejected(r: Reply): Outcome {
  const header = r.headers.get(ACTION_NOT_FOUND_HEADER);
  return [
    r.status === STATUS_CONFLICT && header === "1" && r.json === null,
    `status ${r.status}, ${ACTION_NOT_FOUND_HEADER} ${JSON.stringify(header)}, body ${r.json === null ? "non-JSON" : "JSON"}`,
  ];
}

/** The exact base status and error string, and never a checkoutUrl (the tripwire for a created session). */
function answers(r: Reply, status: number, error: string | RegExp): Outcome {
  const err = typeof r.json?.error === "string" ? r.json.error : "";
  const errorOk = typeof error === "string" ? err === error : error.test(err);
  const noCheckout = !(r.json !== null && "checkoutUrl" in r.json);
  return [
    r.status === status && errorOk && noCheckout,
    `status ${r.status}, error ${JSON.stringify(err)}, checkoutUrl ${noCheckout ? "absent" : "PRESENT"}`,
  ];
}

const failures: string[] = [];

/** Runs one leg; a throw is that leg's FAIL, and later legs still run. */
async function leg(name: string, run: () => Promise<Outcome>): Promise<void> {
  let ok = false;
  let detail: string;
  try {
    [ok, detail] = await run();
  } catch (err) {
    detail = `transport error — ${String(err)}`;
  }
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name.split(" ")[0]);
}

/** The unknown-pack body: never a valid packId, so credits/purchase cannot reach Stripe. */
function unknownPackBody(cookie?: string): RequestInit {
  return {
    headers: cookie ? { ...JSON_HEADERS, cookie } : JSON_HEADERS,
    body: JSON.stringify({ packId: UNKNOWN_PACK }),
  };
}

async function main(): Promise<void> {
  console.log(`EBATT-581 §8.A per-report checkout removal probe against ${BASE_URL}`);

  await leg("RA-581a POST create-session answers 404", async () =>
    gone(await call("a", "POST", CREATE_SESSION, { headers: JSON_HEADERS, body: "{}" })),
  );

  await leg("RA-581b GET create-session answers 404", async () =>
    gone(await call("b", "GET", CREATE_SESSION)),
  );

  // No content-type header: fetch sets the multipart boundary for FormData.
  await leg("RA-581c multipart POST upload-pdf is rejected by Next as an unknown Server Action (409)", async () =>
    actionRejected(await call("c", "POST", UPLOAD_PDF, { body: new FormData() })),
  );

  await leg("RA-581d signed-out credits purchase answers 401", async () =>
    answers(
      await call("d", "POST", CREDITS_PURCHASE, unknownPackBody()),
      STATUS_UNAUTHORIZED,
      ERR_AUTH_REQUIRED,
    ),
  );

  await leg("RA-581e signed-in credits purchase rejects an unknown pack with 400", async () => {
    if (SESSION === "") return [false, "E2E_SESSION_COOKIE unset (leg 0300)"];
    const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
    return answers(
      await call("e", "POST", CREDITS_PURCHASE, unknownPackBody(cookie)),
      STATUS_BAD_REQUEST,
      ERR_INVALID_PACK,
    );
  });

  await leg("RA-581f GET credits purchase answers 405", async () =>
    answers(await call("f", "GET", CREDITS_PURCHASE), STATUS_METHOD_NOT_ALLOWED, ERR_METHOD_NOT_ALLOWED),
  );

  await leg("RA-581g unsigned webhook answers 400", async () =>
    answers(
      await call("g", "POST", WEBHOOK, { headers: JSON_HEADERS, body: "{}" }),
      STATUS_BAD_REQUEST,
      ERR_MISSING_SIGNATURE,
    ),
  );

  await leg("RA-581h verify without session_id answers 400", async () =>
    answers(await call("h", "GET", VERIFY), STATUS_BAD_REQUEST, ERR_MISSING_SESSION_ID),
  );

  await leg("RA-581i verify with a non-Stripe session_id answers 400", async () =>
    answers(
      await call("i", "GET", `${VERIFY}?session_id=${NOT_A_SESSION_ID}`),
      STATUS_BAD_REQUEST,
      ERR_VALIDATION_FAILED,
    ),
  );

  await leg("RA-581j JSON POST upload-pdf answers 404", async () =>
    gone(await call("j", "POST", UPLOAD_PDF, { headers: JSON_HEADERS, body: "{}" })),
  );

  if (failures.length > 0) {
    console.error(`EBATT-581 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-581 §8.A: all legs passed (RA-581a–j)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
