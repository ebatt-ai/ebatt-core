/**
 * EBATT-734 (programme ic-e2e, item P09; PRD E9, decision E-8): the anonymous, read-only check of the
 * interview-capture surface on https://ebatt.ai. Browser-free and signed-out.
 *
 *   npm run verify -- ic-prod-anon                                  # production, the default
 *   BASE_URL=http://localhost:8788 npm run verify -- ic-prod-anon   # a local Workers preview
 *
 * One request per interview route file, plus the two pages and both survey audiences (CHECKS, 25;
 * E-8 allows 30). No request carries a Cookie, Authorization or Origin header or a body, so each API
 * request stops in its route's auth chain before any body read or D1 write; every [id] is PROBE_ID,
 * which matches no row. The script refuses to start while a cookie or session variable is set. It
 * prints each request and its status, never a body. Not an ra-legs probe and not a PR check:
 * .github/workflows/ic-prod-anon.yml runs it nightly and on dispatch.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, type ProbeResponse } from "./lib/probe-fetch";

/** E-8: the check sends at most this many requests. */
export const MAX_REQUESTS = 30;
/** Stands in for every [id] segment; the auth chain refuses before the id is read. */
export const PROBE_ID = "ic-prod-anon-probe";
/** src/app/admin-interviews/page.tsx:35. */
export const LOGIN_REDIRECT = "/auth/login?returnTo=%2Fadmin-interviews";
const DEFAULT_BASE_URL = "https://ebatt.ai";
/** The variables a signed-in probe reads (E2E_SESSION_COOKIE, E2E_MFR_SESSION, …). */
const COOKIE_ENV = /COOKIE|^E2E_\w*SESSION/i;
const REFUSED_EXIT = 2;
const CRASH_EXIT = 1;
const HTTP_OK = 200;
const HTTP_TEMPORARY_REDIRECT = 307;
const HTTP_UNAUTHENTICATED = 401;
const HTTP_SERVER_ERROR = 500;

export type Method = "GET" | "POST" | "PUT" | "DELETE";
export type Expectation = "page" | "login_redirect" | "unauthenticated" | "survey_signed_out";
export interface Check { method: Method; path: string; expect: Expectation }
export interface Observed {
  status: number;
  location: string | null;
  contentType: string;
  setCookieNames: string[];
  json: unknown;
}
interface Envelope { success?: unknown; error?: { type?: unknown; details?: { code?: unknown } } }

const ADMIN = "/api/v1/admin/interviews";
const ME = "/api/v1/interviews/me";
const SURVEY = "/api/v1/interviews/needs-survey";

function api(method: Method, path: string): Check {
  return { method, path, expect: "unauthenticated" };
}

/** One request per route.ts: its GET when it has one, else its only method. */
export const CHECKS: readonly Check[] = [
  { method: "GET", path: "/interview", expect: "page" },
  { method: "GET", path: "/admin-interviews", expect: "login_redirect" },
  api("GET", `${ADMIN}/artefacts/${PROBE_ID}/download`),
  api("GET", `${ADMIN}/bank`),
  api("GET", `${ADMIN}/cohorts`),
  api("GET", `${ADMIN}/cohorts/${PROBE_ID}`),
  api("GET", `${ADMIN}/cohorts/${PROBE_ID}/gate`),
  api("GET", `${ADMIN}/cohorts/${PROBE_ID}/invitations`),
  api("GET", `${ADMIN}/evidence`),
  api("GET", `${ADMIN}/export`),
  api("DELETE", `${ADMIN}/invitations/${PROBE_ID}`),
  api("POST", `${ADMIN}/invitations/${PROBE_ID}/send`),
  api("POST", `${ADMIN}/respondents/${PROBE_ID}/withdraw`),
  api("GET", `${ADMIN}/responses`),
  api("GET", `${ADMIN}/responses/${PROBE_ID}`),
  api("PUT", `${ADMIN}/responses/${PROBE_ID}/review`),
  api("PUT", `${ADMIN}/responses/${PROBE_ID}/verdicts`),
  api("GET", ME),
  api("PUT", `${ME}/answers`),
  api("GET", `${ME}/artefacts`),
  api("POST", `${ME}/chat`),
  api("POST", `${ME}/complete`),
  api("POST", `${ME}/withdraw`),
  { method: "GET", path: `${SURVEY}?audience=user`, expect: "survey_signed_out" },
  { method: "GET", path: `${SURVEY}?audience=vendor`, expect: "survey_signed_out" },
];

/** The names of non-empty cookie or session variables; the check refuses to run while any is set. */
export function cookieEnvNames(env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(env).filter((name) => COOKIE_ENV.test(name) && (env[name] ?? "") !== "").sort();
}

/** The request for `check`: no cookie, no Authorization, no Origin, no body; redirects are not followed. */
export function requestInit(check: Check): RequestInit {
  const accept = check.expect === "page" || check.expect === "login_redirect" ? "text/html" : "application/json";
  return { method: check.method, redirect: "manual", headers: { accept } };
}

/** 401 with the shipped envelope (src/lib/api/response.ts), and `code` in details when given. */
function refusalFinding(observed: Observed, code: string | null): string | null {
  if (observed.status !== HTTP_UNAUTHENTICATED) return `status ${observed.status}, expected 401`;
  const body = (typeof observed.json === "object" && observed.json !== null ? observed.json : {}) as Envelope;
  if (body.success !== false || body.error?.type !== "authentication_error") {
    return "401 without the authentication_error envelope";
  }
  const actual = body.error?.details?.code;
  return code === null || actual === code ? null : `details.code ${String(actual)}, expected ${code}`;
}

/** The redirect's target as path + query; a target on another origin is reported with its origin. */
function redirectTarget(location: string | null, baseUrl: string): string {
  if (location === null) return "none";
  const target = new URL(location, baseUrl);
  const path = `${target.pathname}${target.search}`;
  return target.origin === new URL(baseUrl).origin ? path : `${target.origin}${path}`;
}

/** Why `observed` breaks `check`, or null when it holds. Set-Cookie and 5xx fail every check. */
export function evaluate(check: Check, observed: Observed, baseUrl: string): string | null {
  if (observed.setCookieNames.length > 0) return `Set-Cookie ${observed.setCookieNames.join(",")}`;
  if (observed.status >= HTTP_SERVER_ERROR) return `status ${observed.status}`;
  if (check.expect === "page") {
    return observed.status === HTTP_OK && observed.contentType.startsWith("text/html")
      ? null
      : `status ${observed.status} ${observed.contentType}, expected 200 text/html`;
  }
  if (check.expect === "login_redirect") {
    const target = redirectTarget(observed.location, baseUrl);
    return observed.status === HTTP_TEMPORARY_REDIRECT && target === LOGIN_REDIRECT
      ? null
      : `status ${observed.status} to ${target}, expected 307 to ${LOGIN_REDIRECT}`;
  }
  return refusalFinding(observed, check.expect === "survey_signed_out" ? "signed_out" : null);
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return null; } // non-JSON: evaluate reports the envelope
}

/** What the check reads from a response: never the body beyond the envelope, never a cookie value. */
function observe(res: ProbeResponse): Observed {
  return {
    status: res.status,
    location: res.headers.get("location"),
    contentType: res.headers.get("content-type") ?? "",
    setCookieNames: res.headers.getSetCookie().map((cookie) => cookie.split("=")[0].trim()),
    json: parseJson(res.text),
  };
}

async function main(): Promise<void> {
  const held = cookieEnvNames(process.env);
  if (held.length > 0 || CHECKS.length > MAX_REQUESTS) {
    console.error(`EBATT-734 refused to start: set [${held.join(", ")}], ${CHECKS.length} of ${MAX_REQUESTS} requests`);
    process.exit(REFUSED_EXIT);
  }
  const baseUrl = (process.env.BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const probe = createProbe("EBATT-734 ic-prod-anon");
  console.log(`EBATT-734 anonymous check of ${baseUrl}: ${CHECKS.length} requests, no cookie`);
  for (const [index, check] of CHECKS.entries()) {
    await probe.leg(`734-${String(index + 1).padStart(2, "0")}`, async () => {
      const label = `EBATT-734 ${check.method} ${check.path}`;
      const res = await probeFetch(`${baseUrl}${check.path}`, requestInit(check), { label }).catch((err: unknown) => {
        throw new Error(`${label}: ${errorText(err)}`);
      });
      console.log(`${check.method} ${check.path} -> ${res.status}`);
      return evaluate(check, observe(res), baseUrl);
    });
  }
  probe.finish();
}

// Run only when invoked directly (tsx), not when vitest imports CHECKS/evaluate (the 488 shape).
if (process.argv[1] && /verify-ic-prod-anon(\.ts)?$/.test(process.argv[1])) {
  void main().catch((err: unknown) => {
    console.error(`EBATT-734 check crashed: ${errorText(err)}`);
    process.exit(CRASH_EXIT);
  });
}
