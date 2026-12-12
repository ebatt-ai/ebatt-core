/**
 * Opt-in browser legs RA-551B1–B3 for the EBATT-551 §8.A probe
 * (scripts/verify-ebatt-551-design-package-withdrawal-runtime.ts). Split out to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-549-save-feedback-browser-legs.ts, whose harness this follows:
 * a dynamic `@playwright/test` import, `PW_CHANNEL=chrome` for the system Chrome, and the
 * session cookie added to a `baseURL` context).
 *
 * Runs only under WITHDRAW_BROWSER=1, on the probe's project P; the CI job has no Chromium and
 * never sets the flag, so these legs are not in the gating count. They print through the
 * probe's shared `check()`, so a FAIL fails the run when opted in, and a missing Chromium FAILs
 * every leg naming the cause (never a silent skip).
 *   - RA-551B1 loading /projects/P#assemble-project-package opens the Assemble dialog within
 *     10 s, sends no request to /api/v1/projects/P/package, and leaves the balance unchanged.
 *   - RA-551B2 the E6 next-step CTA opens the dialog on the same page (native fragment
 *     navigation → `hashchange`); Cancel closes it and drops the fragment; the CTA reopens it.
 *   - RA-551B3 /ai-assistant?projectId=P&intent=pick-battery shows the intent opener (control);
 *     the same URL with the withdrawn intent=design-package shows none, and no "Data Center Alpha".
 * Balances come from `page.request` (the J9 / RA-547B1 idiom).
 */
import type { Page } from "@playwright/test";

export const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-551B1", "(browser) /projects/P#assemble-project-package opens the Assemble dialog in 10 s; no package request; balance unchanged"],
  ["RA-551B2", "(browser) the E6 CTA opens the dialog; Cancel closes it and clears the hash; the CTA reopens it"],
  ["RA-551B3", "(browser) ?intent=pick-battery shows the opener (control); ?intent=design-package shows none and no 'Data Center Alpha'"],
];

export interface WithdrawalBrowserCtx {
  baseUrl: string;
  /** The seeded owner's session id (E2E_SESSION_COOKIE). */
  session: string;
  cookieName: string;
  /** Project P from RA-551a; empty when RA-551a failed. */
  projectId: string;
  /** RA-551b passed (E1–E5 complete, so the E6 next-step CTA renders). */
  seeded: boolean;
  check: (leg: string, ok: boolean, detail: string) => void;
  leg: (id: string, fn: () => Promise<[boolean, string]>) => Promise<boolean>;
}

const DIALOG_TIMEOUT_MS = 10_000;
const LOAD_TIMEOUT_MS = 30_000;
const HEADING = "Assemble project package";
/** The opener effect runs after the active-thread response; wait this long before counting none. */
const OPENER_SETTLE_MS = 2_000;

/** The signed-in user's total credits, as J9 reads it; null on any non-200 or shape miss. */
async function pageBalance(page: Page): Promise<number | null> {
  const res = await page.request.get("/api/credits/balance");
  if (!res.ok()) return null;
  const json = (await res.json()) as { balance?: { total_credits?: unknown } };
  return typeof json.balance?.total_credits === "number" ? json.balance.total_credits : null;
}

async function dialogVisible(page: Page): Promise<void> {
  await page.getByRole("dialog").getByRole("heading", { name: HEADING })
    .waitFor({ state: "visible", timeout: DIALOG_TIMEOUT_MS });
}

async function legB1(page: Page, P: string): Promise<[boolean, string]> {
  const before = await pageBalance(page);
  const packageCalls: string[] = [];
  const onRequest = (req: { url(): string }): void => {
    if (req.url().includes(`/api/v1/projects/${P}/package`)) packageCalls.push(req.url());
  };
  page.on("request", onRequest);
  try {
    await page.goto(`/projects/${P}#assemble-project-package`, { timeout: LOAD_TIMEOUT_MS });
    await dialogVisible(page);
  } finally {
    page.off("request", onRequest);
  }
  const after = await pageBalance(page);
  const ok = packageCalls.length === 0 && before !== null && after === before;
  return [ok, `package requests ${JSON.stringify(packageCalls)}, balance before ${before} after ${after}`];
}

async function legB2(page: Page, P: string): Promise<[boolean, string]> {
  await page.goto(`/projects/${P}`, { waitUntil: "networkidle", timeout: LOAD_TIMEOUT_MS });
  const cta = page.getByTestId("next-step-cta");
  await cta.click();
  await dialogVisible(page);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: DIALOG_TIMEOUT_MS });
  const hash = await page.evaluate(() => window.location.hash);
  const open = await page.getByRole("dialog").count();
  await cta.click();
  const reopened = await dialogVisible(page).then(() => true, () => false);
  return [hash === "" && open === 0 && reopened,
    `after Cancel hash ${JSON.stringify(hash)}, dialogs ${open}; reopened by the CTA ${reopened}`];
}

/** Load /ai-assistant for P with `intent`, waiting for the active-thread response the opener gates on. */
async function loadAssistant(page: Page, P: string, intent: string): Promise<void> {
  const active = (r: { url(): string }): boolean =>
    r.url().includes(`/api/v1/ai/threads/active?projectId=${encodeURIComponent(P)}`);
  // Register the wait BEFORE goto so a fast response cannot slip past it.
  const response = page.waitForResponse(active, { timeout: LOAD_TIMEOUT_MS });
  await page.goto(`/ai-assistant?projectId=${P}&intent=${intent}`, { timeout: LOAD_TIMEOUT_MS });
  await response;
}

async function legB3(page: Page, P: string): Promise<[boolean, string]> {
  const opener = page.getByTestId("intent-landing-message");
  await loadAssistant(page, P, "pick-battery");
  const control = await opener.waitFor({ state: "visible", timeout: DIALOG_TIMEOUT_MS }).then(() => true, () => false);
  await loadAssistant(page, P, "design-package");
  await page.waitForTimeout(OPENER_SETTLE_MS);
  const count = await opener.count();
  const alpha = (await page.locator("body").innerText()).includes("Data Center Alpha");
  return [control && count === 0 && !alpha,
    `pick-battery opener visible ${control}; design-package openers ${count}, "Data Center Alpha" on page ${alpha}`];
}

/** RA-551B1–B3. Each fails on its prerequisite when P or the E1–E5 seed is missing. */
export async function browserLegs(ctx: WithdrawalBrowserCtx): Promise<void> {
  const failAll = (detail: string): void => { for (const [id] of BROWSER_LEGS) ctx.check(id, false, detail); };
  if (!ctx.projectId) return failAll("prerequisite RA-551a failed");
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error) {
    return failAll(`Chromium unavailable: @playwright/test did not load — ${String(error)}`);
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
    .catch((error: unknown) => {
      failAll(`Chromium unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return null;
    });
  if (!browser) return;
  try {
    const context = await browser.newContext({ baseURL: ctx.baseUrl });
    await context.addCookies([{ name: ctx.cookieName, value: ctx.session, url: ctx.baseUrl }]);
    const page = await context.newPage();
    const P = ctx.projectId;
    await ctx.leg("RA-551B1", () => legB1(page, P));
    if (ctx.seeded) await ctx.leg("RA-551B2", () => legB2(page, P));
    else ctx.check("RA-551B2", false, "prerequisite RA-551b failed (no E6 next-step CTA without E1-E5 evidence)");
    await ctx.leg("RA-551B3", () => legB3(page, P));
  } finally {
    await browser.close();
  }
}
