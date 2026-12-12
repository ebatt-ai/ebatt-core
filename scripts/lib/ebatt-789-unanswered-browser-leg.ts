/**
 * EBATT-789 §8.A opt-in browser legs RA-789B1/B2 (RA789_BROWSER=1) for
 * scripts/verify-ebatt-789-unanswered-turn.ts. Split out only to keep that probe under the
 * file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-778-card-browser-leg.ts). Playwright is imported dynamically, so the default
 * (CI, browser-free) run never loads it.
 *
 * WHAT THEY PROVE. The probe's thread T on project P ends on the unanswered user row U. Chromium
 * opens `/ai-assistant?projectId=<P>&intent=resume` as the owner:
 *   RA-789B1 (Cosmic, the default flag): the marker shows UNANSWERED_TURN_TEXT with a Retry button;
 *            one click sends exactly one chat request whose last message is U (role user, U_TEXT)
 *            for project P, and T still holds one user row. Fails when the marker is missing, when
 *            Retry sends nothing, twice, or a different turn.
 *   RA-789B2 (Legacy, `ui=legacy` cookie): the marker and its Retry button show. It does not click.
 * Each leg also checks the marker carries its variant's box class, so B2 fails if the cookie did
 * not select Legacy.
 *
 * NO MODEL CALL. Every request to the chat route is aborted in the browser, so the preview never
 * receives one; B1 reads the request body Chromium would have sent.
 *
 * DIAGNOSIS. When the marker is not visible, the failure says whether
 * `GET /api/v1/ai/threads/active?projectId=<P>` ends on a user row, so an API gap and a UI gap read
 * differently. Details carry roles and counts only, never page or body text.
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { probeFetch } from "./probe-fetch";
import { P, T, U_TEXT, threadCounts } from "./ebatt-789-unanswered-legs";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { UNANSWERED_TURN_TEXT } from "../../src/lib/ai/unanswered-turn";

/** How long the rehydrated marker may take to appear. */
const VISIBLE_TIMEOUT_MS = 15_000;
/** How long after the click the first chat request may take. */
const REQUEST_WAIT_MS = 5_000;
/** How long to keep counting after the first request, so a second one is seen. */
const REQUEST_SETTLE_MS = 2_000;
const POLL_MS = 100;
const CHAT_ROUTE = "**/api/v1/ai/chat";
/** The UI-flag cookie name, COOKIE_NAME at src/lib/flags/ui-flag.ts:4 (not imported: that module loads next/headers). */
const UI_COOKIE = "ui";
const MARKER = '[data-testid="unanswered-turn"]';
/** Each variant's marker box class (UnansweredTurnNotice.tsx), so B2 fails if the cookie did not select Legacy. */
const COSMIC_CLASS = "border-rim-hair";
const LEGACY_CLASS = "border-slate-600";

export interface UnansweredBrowserCtx {
  baseUrl: string;
  session: string;
}

/** Untyped wire JSON: `any` is justified because each check reads one field it then tests. */
type Json = Record<string, any>;

/** Launches Chromium, or returns why it could not (a FAIL, never a skip). */
async function launch(): Promise<Browser | string> {
  try {
    const { chromium } = await import("@playwright/test");
    return await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  } catch (err) {
    return `Chromium unavailable: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`;
  }
}

/** A context signed in as the fixture owner, with the Legacy flag cookie when asked. */
async function ownerContext(browser: Browser, ctx: UnansweredBrowserCtx, legacy: boolean): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: ctx.baseUrl });
  const cookies: { name: string; value: string; url: string }[] = [
    { name: SESSION_CONFIG.COOKIE_NAME, value: ctx.session, url: ctx.baseUrl },
  ];
  if (legacy) cookies.push({ name: UI_COOKIE, value: "legacy", url: ctx.baseUrl });
  await context.addCookies(cookies);
  return context;
}

/** Does the rehydrate API end P's thread on a user row? */
async function apiTail(ctx: UnansweredBrowserCtx): Promise<string> {
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/ai/threads/active?projectId=${encodeURIComponent(P)}`,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${ctx.session}` } },
    { retries: 0, label: "EBATT-789 RA-789B GET threads/active" },
  );
  let turns: Json[] = [];
  try {
    const messages = (JSON.parse(res.text) as Json)?.result?.messages;
    turns = Array.isArray(messages) ? (messages as Json[]).filter((m) => m.role === "user" || m.role === "assistant") : [];
  } catch {
    // A non-JSON body: reported below as zero rows with the status.
    turns = [];
  }
  return `threads/active ${res.status} rows=${turns.length} last role=${String(turns[turns.length - 1]?.role)}`;
}

/** Opens P's chat (chat requests aborted and recorded) and checks the marker; null when it shows with Retry. */
async function openMarker(page: Page, ctx: UnansweredBrowserCtx, bodies: string[], boxClass: string): Promise<string | null> {
  await page.route(CHAT_ROUTE, (route) => {
    bodies.push(route.request().postData() ?? "");
    return route.abort();
  });
  await page.goto(`/ai-assistant?projectId=${encodeURIComponent(P)}&intent=resume`);
  const marker = page.locator(MARKER).first();
  try {
    await marker.waitFor({ state: "visible", timeout: VISIBLE_TIMEOUT_MS });
  } catch (err) {
    const why = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return `marker not visible (${why}; ${await apiTail(ctx)})`;
  }
  if (!((await marker.textContent()) ?? "").includes(UNANSWERED_TURN_TEXT)) return "marker lacks UNANSWERED_TURN_TEXT";
  if (!((await marker.getAttribute("class")) ?? "").split(" ").includes(boxClass)) return `marker box lacks ${boxClass} (wrong variant)`;
  if ((await marker.getByRole("button", { name: "Retry" }).count()) !== 1) return "marker holds no Retry button";
  return null;
}

/** Waits for the first recorded request, then REQUEST_SETTLE_MS more so a second one is counted. */
async function settle(page: Page, bodies: string[]): Promise<void> {
  for (let waited = 0; bodies.length === 0 && waited < REQUEST_WAIT_MS; waited += POLL_MS) {
    await page.waitForTimeout(POLL_MS);
  }
  if (bodies.length > 0) await page.waitForTimeout(REQUEST_SETTLE_MS);
}

/** Checks the one Retry request: its last message is U for project P. */
function retryBodyFailure(bodies: string[]): string | null {
  if (bodies.length !== 1) return `${bodies.length} chat request(s) after Retry`;
  let body: Json;
  try {
    body = JSON.parse(bodies[0]) as Json;
  } catch {
    // Not JSON: the transport did not send the body the route reads.
    return "Retry request body is not JSON";
  }
  const messages: Json[] = Array.isArray(body.messages) ? body.messages : [];
  const last = messages[messages.length - 1];
  const parts: Json[] = Array.isArray(last?.parts) ? last.parts : [];
  const failed: string[] = [];
  if (last?.role !== "user") failed.push(`last message role ${String(last?.role)}`);
  if (!parts.some((p) => p.type === "text" && p.text === U_TEXT)) failed.push("last message is not U's text");
  if (body.projectId !== P) failed.push("projectId is not P");
  return failed.length === 0 ? null : `${failed.join("; ")} (messages=${messages.length})`;
}

/** RA-789B1 (Cosmic): the marker shows, and Retry sends U once. `null` = pass. */
export async function ra789B1(ctx: UnansweredBrowserCtx): Promise<string | null> {
  const browser = await launch();
  if (typeof browser === "string") return browser;
  try {
    const page = await (await ownerContext(browser, ctx, false)).newPage();
    const bodies: string[] = [];
    const markerFailure = await openMarker(page, ctx, bodies, COSMIC_CLASS);
    if (markerFailure) return markerFailure;
    if (bodies.length !== 0) return `${bodies.length} chat request(s) before Retry`;
    await page.locator(MARKER).getByRole("button", { name: "Retry" }).click();
    await settle(page, bodies);
    const bodyFailure = retryBodyFailure(bodies);
    const users = threadCounts(T).user;
    if (bodyFailure) return `${bodyFailure} (T user rows=${users})`;
    return users === 1 ? null : `T holds ${users} user rows after Retry`;
  } finally {
    await browser.close();
  }
}

/** RA-789B2 (Legacy): the marker shows with Retry; no click. `null` = pass. */
export async function ra789B2(ctx: UnansweredBrowserCtx): Promise<string | null> {
  const browser = await launch();
  if (typeof browser === "string") return browser;
  try {
    const page = await (await ownerContext(browser, ctx, true)).newPage();
    return await openMarker(page, ctx, [], LEGACY_CLASS);
  } finally {
    await browser.close();
  }
}
