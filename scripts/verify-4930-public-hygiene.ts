/**
 * EBATT-918 §8.A Runtime Acceptance — public hygiene before the source is public.
 * Browser-free, same-origin, read-only (GETs only); consumes the shared fixture
 * session from leg `0300` and writes no D1/R2/KV state.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- 4930-public-hygiene
 *
 *   RA-4930a anonymous GET /api/test-stream  -> 404 (module deleted)
 *   RA-4930b anonymous GET /api/debug/session -> 404 (module deleted)
 *   RA-4930c GET /api/credits/debug: fixture user -> 403, anonymous -> 401/403,
 *            never 200. A missing E2E_SESSION_COOKIE fails the leg (never skips).
 *   RA-4930d GET /tools/ieee-485-battery-sizing?<url-param-token>=anything -> 200
 *            text/html naming the product, and no referenced same-origin
 *            /_next/static/*.js asset carries a preview-key token. Zero
 *            referenced assets fails the leg, so it cannot pass vacuously.
 *
 * The retired tokens are assembled at runtime on purpose: the tree must hold no
 * contiguous copy of either string (PRD P4 acceptance; spec §4.4).
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs, type ProbeResponse } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ORIGIN = new URL(BASE_URL).origin;
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

const URL_PARAM_TOKEN = ["preview", "key"].join("_");
const ENV_TOKEN = ["NEXT_PUBLIC", "PREVIEW", "KEY"].join("_");

const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const PAGE_NAME = "IEEE 485 Battery Sizing Calculator";

const probe = createProbe("EBATT-918");

/** A GET against the preview, bounded by the probe's own deadline. */
function get(path: string, cookie: string | undefined, label: string): Promise<ProbeResponse> {
  const headers: Record<string, string> = {};
  if (cookie !== undefined) headers.cookie = cookie;
  return probeFetch(
    `${BASE_URL}${path}`,
    { headers },
    { timeoutMs: TIMEOUT_MS, retries: 0, label },
  );
}

/** Every same-origin /_next/static/*.js URL named by a src= or href= attribute. */
function staticAssets(html: string): string[] {
  const found = new Set<string>();
  const attr = /(?:src|href)="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = attr.exec(html)) !== null) {
    let url: URL;
    try {
      url = new URL(match[1], BASE_URL);
    } catch {
      continue;
    }
    if (url.origin !== ORIGIN) continue;
    if (!url.pathname.startsWith("/_next/static/")) continue;
    if (!url.pathname.endsWith(".js")) continue;
    found.add(url.toString());
  }
  return [...found];
}

function legA(): Promise<string | null> {
  return get("/api/test-stream", undefined, "RA-4930a GET /api/test-stream").then((res) =>
    res.status === 404 ? null : `status=${res.status} (expected 404)`,
  );
}

function legB(): Promise<string | null> {
  return get("/api/debug/session", undefined, "RA-4930b GET /api/debug/session").then((res) =>
    res.status === 404 ? null : `status=${res.status} (expected 404)`,
  );
}

async function legC(): Promise<string | null> {
  const anonymous = await get("/api/credits/debug", undefined, "RA-4930c anonymous GET /api/credits/debug");
  if (anonymous.status === 200) return "anonymous request returned 200 — the route is not authenticated";
  if (anonymous.status !== 401 && anonymous.status !== 403) {
    return `anonymous status=${anonymous.status} (expected 401 or 403)`;
  }
  if (!SESSION) {
    return "E2E_SESSION_COOKIE is unset — the shared fixture session is required (a missing fixture fails, never skips)";
  }
  const authed = await get("/api/credits/debug", COOKIE, "RA-4930c fixture GET /api/credits/debug");
  if (authed.status === 200) return "fixture user returned 200 — the route admitted a non-operator";
  if (authed.status !== 403) return `fixture status=${authed.status} (expected 403)`;
  return null;
}

async function legD(): Promise<string | null> {
  const page = await get(`${PAGE_PATH}?${URL_PARAM_TOKEN}=anything`, undefined, "RA-4930d page GET");
  if (page.status !== 200) return `page status=${page.status} (expected 200)`;
  const contentType = page.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html")) return `content-type=${contentType} (expected text/html)`;
  if (!page.text.includes(PAGE_NAME)) return `page body does not name "${PAGE_NAME}"`;

  const assets = staticAssets(page.text);
  if (assets.length === 0) {
    return "page references zero same-origin /_next/static/*.js assets — refusing to pass vacuously";
  }

  const notOk: string[] = [];
  const withToken: string[] = [];
  for (const asset of assets) {
    const res = await probeFetch(asset, {}, { timeoutMs: TIMEOUT_MS, retries: 0, label: `RA-4930d asset ${asset}` });
    if (res.status !== 200) {
      notOk.push(`${asset} -> ${res.status}`);
      continue;
    }
    if (res.text.includes(URL_PARAM_TOKEN) || res.text.includes(ENV_TOKEN)) withToken.push(asset);
  }
  if (notOk.length > 0) {
    return `${notOk.length} referenced asset(s) answered non-200: ${notOk.slice(0, 3).join(", ")}`;
  }
  if (withToken.length > 0) {
    return `${withToken.length} asset(s) carry a preview-key token: ${withToken.slice(0, 3).join(", ")}`;
  }
  return null;
}

async function main(): Promise<void> {
  await probe.leg("4930a", legA);
  await probe.leg("4930b", legB);
  await probe.leg("4930c", legC);
  await probe.leg("4930d", legD);
  probe.finish();
}

void main().catch((err) => {
  probe.fail("4930x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
