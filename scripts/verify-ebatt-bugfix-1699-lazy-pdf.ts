/**
 * EBATT-BUGFIX-1699 §8.A Runtime Acceptance (#1699): /design-studio no longer ships the @react-pdf/renderer stack
 * in its eager JS; the PDF chunks load only when a signed-in user clicks "Generate drawings".
 *
 * Legs:
 *   RA-1699a  (browser-free, anonymous, always runs; the CI leg) GET /design-studio → 200 text/html; every
 *             `static/chunks/….js` path in the HTML (script tags and RSC flight strings alike, deliberately
 *             over-collected: the eager set) is fetched → 200, and none contains REACT_PDF_SIGNATURE. The eager set
 *             must include ≥ 1 chunk the flight payload lists for the route's own `__PAGE__` segment (no vacuous
 *             pass; Next 16 / Turbopack has no `app/design-studio/page-*.js` path to match). Positive control, over
 *             what the page serves rather than the build dir: a breadth-first walk from the eager set through every
 *             chunk path each fetched chunk names (scripts/lib/served-chunks.ts) reaches a LAZY chunk carrying the
 *             signature, so the literal still discriminates and react-pdf is still loadable.
 *   RA-1699B1 (LAZYPDF_BROWSER=1, anonymous; else SKIP) Chromium 1280 × 800 opens /design-studio, waits for
 *             networkidle, collects every JS response; none contains the signature. Prints count and bytes.
 *             If networkidle never comes (a non-JS request left open), the wait falls back to 3 s with no new JS
 *             response and prints a NOTE line; the signature assertion is unchanged.
 *   RA-1699B2 (LAZYPDF_BROWSER=1 and E2E_SESSION_COOKIE; else SKIP; preview only) a fresh project, the studio
 *             at ?projectId=…&systemVoltage=48&batteryCount=4&panel=drawings, Generate Layout; no JS response
 *             before the "Generate drawings" click contains the signature, one after it does, the drawings save
 *             POST is 2xx with exactly FLOOR and ELEVATION_2D (EBATT-758: no FLOOR3D without a snapshot). The
 *             project is archived in `finally`.
 *
 * Writes: RA-1699a/B1 none (anonymous GETs). RA-1699B2, as the shared E2E user: 1 project POST, 1 drawings prepare
 * POST, 1 drawings save POST, ≤ 1 mismatch-retry POST, 1 archive PATCH. Never E2E_PROJECT_ID.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1699-lazy-pdf
 *   LAZYPDF_BROWSER=1 BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=… npm run verify -- ebatt-bugfix-1699-lazy-pdf
 *   LAZYPDF_BROWSER=1 BASE_URL=https://ebatt.ai npx tsx scripts/verify-ebatt-bugfix-1699-lazy-pdf.ts   # operator
 *
 * B2's in-browser POSTs need `npm run preview:local` (routes stripped); plain `npm run preview` answers them 403
 * (iwo-dbos-stack#46, see scripts/verify-design-studio-runtime.ts).
 *
 * Exit 0 = every run leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, pageChunks, reachableChunks } from "./lib/served-chunks";
import { SESSION_CONFIG } from "../src/lib/auth/types";

/** pdfkit's document-info default (`Producer:"PDFKit"`), minified into the pdfkit chunk that `pdf().toBlob()` needs.
 *  Chosen 2026-10-08 (EBATT-BUGFIX-1699 planner, re-checked by the builder): `grep -rlF PDFKit .next/static` matched
 *  exactly one chunk (the pdfkit chunk) in both the pre- and post-fix builds; `Helvetica-Bold` also hits an unrelated
 *  chunk, `react-pdf` is a strippable module path. */
const REACT_PDF_SIGNATURE = "PDFKit";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
const STUDIO = "/design-studio";
const DOC_TYPES = ["FLOOR", "ELEVATION_2D"];
const VIEW = { width: 1280, height: 800 };
const NAV_TIMEOUT_MS = 45_000;
const WAIT_MS = 15_000;
const LAYOUT_TIMEOUT_MS = 60_000;
const SAVE_TIMEOUT_MS = 120_000;
/** networkidle fallback: JS counts as settled after this long with no new JS response, bounded by JS_SETTLE_MAX_MS. */
const JS_QUIET_MS = 3_000;
const JS_SETTLE_MAX_MS = 30_000;
const POLL_MS = 250;
/** Studio deep link: the URL seeds a 48 V / 4-block design (use3DHydration priority 1) so Generate Layout has input. */
const B2_QUERY = "systemVoltage=48&batteryCount=4&panel=drawings";

type Check = [label: string, ok: boolean, detail?: string];
let failures = 0;

/** One `PASS  RA-1699x — …` / `FAIL  RA-1699x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] =>
    [["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

async function legA(): Promise<Check[]> {
  const page = await probeFetch(`${BASE_URL}${STUDIO}`, {}, { retries: 1, label: "ebatt-1699 GET /design-studio" });
  const type = page.headers.get("content-type") ?? "";
  const checks: Check[] = [[`GET ${STUDIO} → 200 text/html`, page.status === 200 && type.includes("text/html"),
    `status ${page.status}, ${type}`]];
  if (page.status !== 200) return checks;
  const walk = await reachableChunks(BASE_URL, page.text, { label: "ebatt-1699" });
  const own = pageChunks(page.text).filter((p) => walk.eager.includes(p));
  checks.push(["the eager set includes ≥ 1 of the route's own __PAGE__ chunks", own.length > 0,
    `${walk.eager.length} eager chunk paths, ${own.length} __PAGE__`]);
  const badEager = walk.eager.filter((p) => !walk.bodies.has(p)).map((p) => `${p} → ${walk.failed.get(p) ?? "not fetched"}`);
  const bytes = walk.eager.reduce((n, p) => n + (walk.bodies.get(p)?.length ?? 0), 0);
  checks.push(["every eager chunk → 200", badEager.length === 0,
    badEager.join("; ") || `${walk.eager.length} chunks, ${bytes} chars`]);
  const hits = chunksContaining(walk.bodies, REACT_PDF_SIGNATURE);
  const eagerHits = hits.filter((p) => walk.eager.includes(p));
  const lazyHits = hits.filter((p) => !walk.eager.includes(p));
  checks.push([`no eager chunk contains "${REACT_PDF_SIGNATURE}"`, eagerHits.length === 0, eagerHits.join(", ") || "0 hits"]);
  checks.push([`positive control: a lazily reachable chunk contains "${REACT_PDF_SIGNATURE}"`, lazyHits.length >= 1,
    `${lazyHits.join(", ") || "0 hits"} (walked ${walk.bodies.size}${walk.capped ? ", CAPPED" : ""})`]);
  return checks;
}

type Browser = Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>;
type BrowserContext = Awaited<ReturnType<Browser["newContext"]>>;
type Page = Awaited<ReturnType<BrowserContext["newPage"]>>;
type PwResponse = import("@playwright/test").Response;

interface JsHit { url: string; bytes: number; signature: boolean; error?: string }

interface JsCollector { hits: JsHit[]; seen: () => number; settle: () => Promise<void> }

/** Collects every JS response's body on `page`; `settle()` waits for the pending reads. */
function collectJs(page: Page): JsCollector {
  const hits: JsHit[] = [];
  const pending: Promise<void>[] = [];
  page.on("response", (res) => {
    const type = res.headers()["content-type"] ?? "";
    if (!new URL(res.url()).pathname.endsWith(".js") && !type.includes("javascript")) return;
    pending.push(res.body().then(
      (b) => { hits.push({ url: res.url(), bytes: b.byteLength, signature: b.toString("utf8").includes(REACT_PDF_SIGNATURE) }); },
      (e: unknown) => { hits.push({ url: res.url(), bytes: 0, signature: false, error: e instanceof Error ? e.message : String(e) }); },
    ));
  });
  return { hits, seen: () => pending.length, settle: async () => { await Promise.all(pending); } };
}

/** Waits for networkidle; if a non-JS request never finishes (e.g. `/api/auth/check` under plain `next start`,
 *  which has no Workers bindings), falls back to "no new JS response for JS_QUIET_MS" and prints a NOTE. */
async function waitForJsSettled(page: Page, js: JsCollector, where: string): Promise<void> {
  const idle = await page.waitForLoadState("networkidle", { timeout: NAV_TIMEOUT_MS }).then(() => true, () => false);
  if (!idle) {
    console.log(`NOTE  ${where}: networkidle not reached in ${NAV_TIMEOUT_MS} ms; waiting for ${JS_QUIET_MS} ms with no new JS`);
    const start = Date.now();
    let count = js.seen();
    let quietSince = Date.now();
    while (Date.now() - quietSince < JS_QUIET_MS && Date.now() - start < JS_SETTLE_MAX_MS) {
      await page.waitForTimeout(POLL_MS);
      if (js.seen() !== count) { count = js.seen(); quietSince = Date.now(); }
    }
  }
  await js.settle();
}

const bodyErrors = (hits: JsHit[]): Check => {
  const errs = hits.filter((h) => h.error);
  return ["every JS body was readable", errs.length === 0, errs.map((h) => `${h.url}: ${h.error}`).join("; ") || undefined];
};

async function anonymousScenario(browser: Browser): Promise<Check[]> {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    const js = collectJs(page);
    await page.goto(`${BASE_URL}${STUDIO}`, { waitUntil: "load", timeout: NAV_TIMEOUT_MS });
    await waitForJsSettled(page, js, "RA-1699B1");
    const bytes = js.hits.reduce((n, h) => n + h.bytes, 0);
    const sig = js.hits.filter((h) => h.signature).map((h) => h.url);
    return [
      ["≥ 1 JS response loaded", js.hits.length >= 1, `${js.hits.length} JS responses, ${bytes} bytes`],
      bodyErrors(js.hits),
      [`no JS response contains "${REACT_PDF_SIGNATURE}"`, sig.length === 0, sig.join(", ") || "0 hits"],
    ];
  } finally {
    await context.close();
  }
}

interface Reply { status: number; text: string; id?: string }

/** One request as the shared E2E user; no retries (a mutating call is never retried). */
async function call(label: string, method: string, apiPath: string, body: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${apiPath}`, {
    method, headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body),
  }, { retries: 0, label: `ebatt-1699 ${label}` });
  try {
    const id = (JSON.parse(res.text) as { result?: { project?: { id?: unknown } } }).result?.project?.id;
    return { status: res.status, text: res.text.slice(0, 300), id: typeof id === "string" ? id : undefined };
  } catch {
    return { status: res.status, text: res.text.slice(0, 300) }; // an HTML error page fails on its status
  }
}

const isSave = (r: PwResponse): boolean =>
  r.request().method() === "POST" && /^\/api\/v1\/projects\/[^/]+\/drawings$/.test(new URL(r.url()).pathname);

/** Studio → Generate Layout → pre-click snapshot → Generate drawings → the save and the post-click JS. */
async function generateDrawings(context: BrowserContext, id: string): Promise<Check[]> {
  const page = await context.newPage();
  const js = collectJs(page);
  await page.goto(`${BASE_URL}${STUDIO}?projectId=${encodeURIComponent(id)}&${B2_QUERY}`,
    { waitUntil: "load", timeout: NAV_TIMEOUT_MS });
  await waitForJsSettled(page, js, "RA-1699B2 page load");
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
  await page.getByRole("button", { name: "Generate Layout" }).click({ timeout: WAIT_MS });
  const generate = page.getByRole("button", { name: "Generate drawings" });
  await generate.waitFor({ state: "visible", timeout: LAYOUT_TIMEOUT_MS });
  await waitForJsSettled(page, js, "RA-1699B2 before the click");
  const before = js.hits.length;
  const preSig = js.hits.filter((h) => h.signature).map((h) => h.url);
  const save = page.waitForResponse(isSave, { timeout: SAVE_TIMEOUT_MS });
  await generate.click();
  const res = await save;
  await js.settle();
  const after = js.hits.slice(before);
  const postSig = after.filter((h) => h.signature).map((h) => h.url);
  const body = await res.json().catch(() => null) as { result?: { drawings?: { docType?: string }[] } } | null;
  const types = (body?.result?.drawings ?? []).map((d) => d.docType ?? "").sort();
  return [
    [`before the click: no JS response contains "${REACT_PDF_SIGNATURE}"`, preSig.length === 0,
      `${before} JS responses; ${preSig.join(", ") || "0 hits"}`],
    [`after the click: a JS response contains "${REACT_PDF_SIGNATURE}"`, postSig.length >= 1,
      `${after.length} JS responses after the click; ${postSig.join(", ") || "0 hits"}`],
    bodyErrors(js.hits),
    ["the drawings save POST → 2xx", res.status() >= 200 && res.status() < 300, `status ${res.status()}`],
    ["the save returns exactly FLOOR and ELEVATION_2D", JSON.stringify(types) === JSON.stringify([...DOC_TYPES].sort()),
      JSON.stringify(types)],
  ];
}

async function signedInScenario(browser: Browser): Promise<Check[]> {
  const create = await call("B2 POST project", "POST", "/api/v1/projects", { name: "RA-1699 lazy pdf" });
  if (create.status !== 201 || !create.id) {
    return [["POST /api/v1/projects → 201 with an id", false, `status ${create.status} — ${create.text}`]];
  }
  const id = create.id;
  const checks: Check[] = [["POST /api/v1/projects → 201 with an id", true, id]];
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  try {
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    checks.push(...(await generateDrawings(context, id)));
  } catch (e: unknown) {
    checks.push(["B2 generate flow ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]);
  } finally {
    await context.close();
    const archive = await call("B2 archive", "PATCH", `/api/v1/projects/${encodeURIComponent(id)}/archive`, {});
    checks.push(["cleanup: PATCH …/archive → 200", archive.status === 200, `status ${archive.status} — ${archive.text}`]);
  }
  return checks;
}

async function browserLegs(): Promise<void> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    await leg("RA-1699B1", "browser legs", async () => [["Chromium available", false, String(error)]]);
    return;
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    await leg("RA-1699B1", `browser, anonymous: /design-studio, once its JS settles, loads no JS carrying "${REACT_PDF_SIGNATURE}"`,
      () => anonymousScenario(browser));
    if (!SESSION) console.log("SKIP  RA-1699B2  set E2E_SESSION_COOKIE");
    else await leg("RA-1699B2", "browser, signed in: the PDF chunk loads only on Generate drawings, and the three drawings save",
      () => signedInScenario(browser));
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1699 §8.A lazy PDF probe against ${BASE_URL}`);
  await leg("RA-1699a", `anonymous /design-studio serves no eager chunk carrying "${REACT_PDF_SIGNATURE}"; a lazy one does`, legA);
  if (process.env.LAZYPDF_BROWSER === "1") await browserLegs();
  else {
    console.log("SKIP  RA-1699B1  set LAZYPDF_BROWSER=1");
    console.log("SKIP  RA-1699B2  set LAZYPDF_BROWSER=1 and E2E_SESSION_COOKIE");
  }
  if (failures === 0) return;
  console.log(`${failures} leg(s) failed`);
  process.exit(1);
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1699 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
