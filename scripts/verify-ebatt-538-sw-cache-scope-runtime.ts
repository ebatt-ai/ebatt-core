/**
 * EBATT-538 §8.A Runtime Acceptance: the service worker stores nothing per-user
 * (D7, #1139), and (EBATT-BUGFIX-1161) answers only an explicit allow-list of static
 * assets. Proven against the /sw.js a REAL Workers preview serves.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1130-…` runs this in ebatt-269-runtime).
 * The served script runs in scripts/lib/sw-sandbox.ts with the preview as its network,
 * and every request it makes carries the seeded owner's session cookie, as a signed-in
 * browser's worker would send it.
 *
 *   RA-538a GET /sw.js → 200, JavaScript, and it is the current (CURRENT_VERSION) worker,
 *           not a stale asset.
 *   RA-538b install against the preview succeeds; CURRENT_CACHE holds `/` and `/offline`.
 *   RA-538c activate deletes the seeded ebatt-v1-api and ebatt-v1-static caches.
 *   RA-538d control: the owner's GET /api/v1/projects is 200 and names the seeded project
 *           (per-user data); the worker answers neither a fetch nor a navigation to it.
 *   RA-538e the worker answers no `?_rsc=` + `RSC: 1`, `RSC: 1` alone, or /_next/data/ request.
 *   RA-538f a signed-in navigation to the project page is served (its HTML names the
 *           project) and not stored.
 *   RA-538g control: a hashed /_next/static/ script named by the served home page is
 *           still answered and cached, so the worker was live when it declined the rest.
 *   RA-538h census: no cache key contains /api/ or _rsc, and no stored body contains
 *           the project name or the session token.
 *   RA-1161a anonymous: the served worker leaves /robots.txt, an extension-less page-route
 *           GET and a `.pdf?x=1` GET to the browser; it answers (200) a precached icon,
 *           /manifest.json and /favicon.ico (the extension allow-list, not precached);
 *           activate deletes a seeded ebatt-v2-static cache (the old catch-all's store).
 *
 * RA-1161a needs no fixture and sends no cookie, so the operator can run it against
 * production. Without the E2E_* fixtures such a run prints `PASS  RA-1161a` plus eight
 * `FAIL  RA-538…` ("fixtures unset") lines and exits 1; that is expected there.
 *
 * WHAT IT DOES NOT PROVE: a real browser's Cache Storage or update lifecycle. That is
 * SW_BROWSER=1 (§8.A.2, Tester-run; ebatt-269-runtime has no Chromium). Nor the
 * production Library metric (operator, after P01 and P16 are both deployed).
 *
 * SW_BROWSER=1 (real Chromium, service workers allowed, same preview and fixture):
 *   RA-538B1 /projects ends up controlled by /sw.js, so B2–B4 are not vacuous.
 *   RA-538B2 a pre-seeded ebatt-v1-api cache is gone; CURRENT_CACHE is the only cache.
 *   RA-538B3 after a Library row click (an `?_rsc=` fetch), Back, a load of the project
 *            page and a page-issued GET /api/v1/projects, no key contains /api/ or _rsc
 *            and the project page URL is not stored.
 *   RA-538B4 CURRENT_CACHE still holds /offline.
 *
 * LEG NAMING IS LOAD-BEARING: `PASS  ` / `FAIL  ` with TWO spaces, because
 * scripts/ra-floor-guard.sh counts `PASS  RA-`. The 9 default legs raise the census;
 * no .github/ra-floor.json edit. NEVER SELF-SKIPS: a missing fixture var fails every
 * RA-538 leg and exits 1 (#785). Read-only: GETs only.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export ')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-538-sw-cache-scope-runtime
 *        SW_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-538-sw-cache-scope-runtime
 *        (PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.)
 */
import { probeFetch } from "./lib/probe-fetch";
import { loadServiceWorker, type SwNetwork } from "./lib/sw-sandbox";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ORIGIN = new URL(BASE_URL).origin;
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECT_ID = process.env.E2E_PROJECT_ID ?? "";
const BROWSER = process.env.SW_BROWSER === "1";

/** The seeded project's name (scripts/seed-runtime-acceptance-e2e.ts:387). */
const PROJECT_NAME = "E2E Runtime Acceptance";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const PROJECT_PATH = `/projects/${PROJECT_ID}`;
const PER_USER_KEY = /\/api\/|[?&]_rsc(=|&|$)/;
const CURRENT_VERSION = "ebatt-v3";
const CURRENT_CACHE = `${CURRENT_VERSION}-static`;
const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

const LEGS = BROWSER
  ? [
      "RA-538B1 /projects is controlled by /sw.js",
      `RA-538B2 the seeded ebatt-v1-api cache is gone; ${CURRENT_CACHE} is the only cache`,
      "RA-538B3 navigating the app stores no /api/, _rsc or project page URL",
      `RA-538B4 ${CURRENT_CACHE} still holds /offline`,
    ]
  : [
      `RA-538a the preview serves the ${CURRENT_VERSION} worker at /sw.js`,
      "RA-538b the served worker installs against the preview and precaches / and /offline",
      "RA-538c activate deletes the ebatt-v1-api and ebatt-v1-static caches",
      "RA-538d the worker leaves the owner's GET /api/v1/projects to the browser",
      "RA-538e the worker leaves ?_rsc=, RSC: 1 and /_next/data/ requests to the browser",
      "RA-538f a signed-in navigation is served and not stored",
      "RA-538g hashed /_next/static/ assets are still answered and cached",
      "RA-538h no cache key names /api/ or _rsc and no stored body holds per-user content",
      "RA-1161a the served worker answers only allow-listed static assets and drops the ebatt-v2 cache",
    ];
const ALLOW_LIST_LEG = 8;

const failures: string[] = [];

function check(index: number, ok: boolean, detail: string): void {
  const name = LEGS[index];
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** The preview as the sandboxed worker's `fetch`, with the given session cookie or none. */
function previewNetwork(cookie: string | undefined): SwNetwork {
  return async (request) => {
    const headers = new Headers(request.headers);
    if (cookie !== undefined) headers.set("cookie", cookie);
    const res = await probeFetch(request.url, { headers }, { label: `RA worker GET ${request.url}` });
    return new Response(NULL_BODY_STATUS.has(res.status) ? null : res.text, {
      status: res.status,
      headers: res.headers,
    });
  };
}

/** The preview, reached with the owner's cookie, as a signed-in browser's worker would. */
const network = previewNetwork(COOKIE);
/** The preview with no cookie, so RA-1161a also runs against production. */
const anonymousNetwork = previewNetwork(undefined);

async function browserFreeLegs(): Promise<void> {
  const served = await probeFetch(`${BASE_URL}/sw.js`, {}, { label: "RA-538a GET /sw.js" });
  const type = served.headers.get("content-type") ?? "";
  const isCurrent = served.text.includes(`CACHE_VERSION = '${CURRENT_VERSION}'`);
  check(0, served.status === 200 && /javascript/.test(type) && isCurrent, `status=${served.status} content-type=${type} ${CURRENT_VERSION}=${isCurrent}`);

  const sw = loadServiceWorker(served.text, ORIGIN, network);
  sw.seed("ebatt-v1-api", "/api/v1/projects", '{"seededBy":"EBATT-538"}');
  sw.seed("ebatt-v1-static", PROJECT_PATH, "<html>seeded by EBATT-538</html>");

  const installError = await sw.install().then(() => "", (err: unknown) => String(err));
  const afterInstall = await sw.entries();
  const precached = Object.keys(afterInstall[CURRENT_CACHE] ?? {});
  check(1, installError === "" && precached.includes(`${ORIGIN}/`) && precached.includes(`${ORIGIN}/offline`), `install=${installError || "ok"} precached=${precached.join(",")}`);

  await sw.activate();
  const names = Object.keys(await sw.entries());
  check(2, names.length === 1 && names[0] === CURRENT_CACHE, `caches=${names.join(",")}`);

  const direct = await probeFetch(`${BASE_URL}/api/v1/projects`, { headers: { cookie: COOKIE } }, { label: "RA-538d GET /api/v1/projects" });
  const apiFetch = await sw.fetch("/api/v1/projects");
  const apiNavigate = await sw.fetch("/api/v1/projects", { mode: "navigate" });
  const perUser = direct.status === 200 && direct.text.includes(PROJECT_NAME);
  check(3, perUser && !apiFetch.responded && !apiNavigate.responded, `direct=${direct.status} names-project=${perUser} answered fetch=${apiFetch.responded} navigate=${apiNavigate.responded}`);

  const rsc = [
    await sw.fetch(`${PROJECT_PATH}?_rsc=ebatt538`, { headers: { RSC: "1" } }),
    await sw.fetch(PROJECT_PATH, { headers: { RSC: "1" } }),
    await sw.fetch("/_next/data/ebatt-538/projects.json"),
  ].map((outcome) => outcome.responded);
  check(4, rsc.every((answered) => !answered), `answered [?_rsc=, RSC header, /_next/data/]=${rsc.join(",")}`);

  const nav = await sw.fetch(PROJECT_PATH, { mode: "navigate" });
  const navBody = (await nav.response?.text()) ?? "";
  const navStored = Object.values(await sw.entries()).some((cache) => `${ORIGIN}${PROJECT_PATH}` in cache);
  check(5, nav.response?.status === 200 && navBody.includes(PROJECT_NAME) && !navStored, `status=${nav.response?.status} names-project=${navBody.includes(PROJECT_NAME)} stored=${navStored}`);

  const chunk = /\/_next\/static\/[^"'\s?]+\.js/.exec(afterInstall[CURRENT_CACHE]?.[`${ORIGIN}/`] ?? "")?.[0];
  const asset = chunk ? await sw.fetch(chunk) : undefined;
  const assetStored = chunk !== undefined && `${ORIGIN}${chunk}` in ((await sw.entries())[CURRENT_CACHE] ?? {});
  check(6, asset?.responded === true && asset.response?.status === 200 && assetStored, `chunk=${chunk ?? "none found in /"} answered=${asset?.responded} stored=${assetStored}`);

  const entries = Object.values(await sw.entries());
  const perUserKeys = entries.flatMap((cache) => Object.keys(cache)).filter((key) => PER_USER_KEY.test(key));
  const leaks = entries.flatMap((cache) => Object.values(cache)).filter((body) => body.includes(PROJECT_NAME) || body.includes(SESSION));
  check(7, perUserKeys.length === 0 && leaks.length === 0, `per-user keys=${perUserKeys.join(",") || "none"} bodies with project name or token=${leaks.length}`);
}

/** RA-1161a: anonymous, so it needs no fixture. Only allow-listed static assets are answered. */
async function allowListLeg(index: number): Promise<void> {
  const served = await probeFetch(`${BASE_URL}/sw.js`, {}, { label: "RA-1161a GET /sw.js" });
  const sw = loadServiceWorker(served.text, ORIGIN, anonymousNetwork);
  sw.seed("ebatt-v2-static", "/projects/ebatt-1161/export", "seeded by EBATT-BUGFIX-1161");
  await sw.install();
  await sw.activate();

  const leftAlone = ["/robots.txt", "/projects/ebatt-1161/export", "/some/page-route.pdf?x=1"];
  const answered = ["/icons/icon-192x192.png", "/manifest.json", "/favicon.ico"];
  const notAnswered: string[] = [];
  for (const path of leftAlone) {
    if ((await sw.fetch(path)).responded) notAnswered.push(`${path}=answered`);
  }
  for (const path of answered) {
    const outcome = await sw.fetch(path);
    if (!outcome.responded || outcome.response?.status !== 200) {
      notAnswered.push(`${path}=answered:${outcome.responded}/status:${outcome.response?.status}`);
    }
  }
  const names = Object.keys(await sw.entries());
  const evicted = !names.includes("ebatt-v2-static");
  check(index, notAnswered.length === 0 && evicted, `wrong=${notAnswered.join(",") || "none"} caches=${names.join(",")}`);
}

async function browserLegs(): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL, serviceWorkers: "allow" });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    // Seed what the ebatt-v1 worker left behind, from a document that registers no worker.
    await page.goto("/robots.txt");
    await page.evaluate(async () => {
      const cache = await caches.open("ebatt-v1-api");
      await cache.put("/api/v1/projects", new Response('{"seededBy":"EBATT-538"}'));
    });
    await page.goto("/projects");
    const scriptURL = await page
      .waitForFunction(() => navigator.serviceWorker.controller?.scriptURL, undefined, { timeout: 15_000 })
      .then((handle) => handle.jsonValue())
      .catch(() => undefined);
    check(0, typeof scriptURL === "string" && scriptURL.endsWith("/sw.js"), `controller=${scriptURL ?? "none within 15 s"}`);

    await page.locator(`a[href="${PROJECT_PATH}"]`).first().click();
    await page.waitForURL(`**${PROJECT_PATH}`, { timeout: 15_000 });
    await page.goBack();
    await page.goto(PROJECT_PATH);
    await page.evaluate(() => fetch("/api/v1/projects").then((res) => res.status));
    const stored = await page.evaluate(async () => {
      const out: Record<string, string[]> = {};
      for (const name of await caches.keys()) {
        out[name] = (await (await caches.open(name)).keys()).map((req) => req.url);
      }
      return out;
    });
    const names = Object.keys(stored);
    check(1, names.length === 1 && names[0] === CURRENT_CACHE, `caches=${names.join(",")}`);
    const perUser = Object.values(stored).flat().filter((key) => PER_USER_KEY.test(key) || key === `${ORIGIN}${PROJECT_PATH}`);
    check(2, perUser.length === 0, `stored per-user URLs=${perUser.join(",")}`);
    const current = stored[CURRENT_CACHE] ?? [];
    check(3, current.includes(`${ORIGIN}/offline`), `${CURRENT_CACHE} holds ${current.length} entries, no /offline`);
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  if (!SESSION || !PROJECT_ID) {
    LEGS.forEach((name, index) => {
      if (name.startsWith("RA-538")) check(index, false, "E2E_SESSION_COOKIE / E2E_PROJECT_ID unset — the 0300 seed leg did not export them");
    });
  } else {
    try {
      await (BROWSER ? browserLegs() : browserFreeLegs());
    } catch (err) {
      console.log(`FAIL  RA-538 probe aborted before every leg reported — ${String(err)}`);
      failures.push("aborted");
    }
  }
  if (!BROWSER) {
    try {
      await allowListLeg(ALLOW_LIST_LEG);
    } catch (err) {
      console.log(`FAIL  RA-1161a probe aborted — ${String(err)}`);
      failures.push("RA-1161a aborted");
    }
  }
  if (failures.length > 0) {
    console.log(`\n[§8.A] FAILED — ${failures.length} EBATT-538/1161 leg(s): ${failures.join("; ")}`);
    process.exit(1);
  }
  console.log(`\n[§8.A] PASSED — all ${LEGS.length} EBATT-538/1161 ${BROWSER ? "browser" : "runtime"} legs green.`);
}

void main();
