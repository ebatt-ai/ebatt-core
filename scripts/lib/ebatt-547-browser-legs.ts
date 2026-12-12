/**
 * Sprint 5–6 opt-in legs RA-547B1/B2/B3 for the EBATT-547 §8.A probe
 * (scripts/verify-ebatt-547-project-package-runtime.ts). Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-544-browser-leg.ts).
 *
 * Runs only under RA547_BROWSER=1, in Playwright Chromium (`PW_CHANNEL=chrome` fallback),
 * against the probe's project Q; CI never sets the flag, so these legs are not in the gating
 * count. They print through the probe's shared `check()`, so a FAIL fails the run when opted in.
 *   - RA-547B1 opening the dialog shows Missing, IEEE 485 and the cost; Cancel closes it; the
 *     balance is unchanged and no PROJECT_PACKAGE is filed for Q.
 *   - RA-547B2 confirming shows "Project package assembled", charges exactly the package cost,
 *     files one package for Q, and E6 reads complete after a reload.
 *   - RA-547B3 (Sprint 6, on RA-547m's project R) clicking Regenerate on the S3 INSTALL renders
 *     the Pro PDF in the browser and POSTs it: 200, current_rev 2, rev 2 larger than 1000 bytes,
 *     the download starts %PDF-, and the toast "Regenerated <docNumber>" shows.
 * Balances come from `page.request` (the J9 idiom) so no bare `fetch(` is used here. Every id
 * interpolated into SQL passes `sqlId` first.
 */
import type { Page } from "@playwright/test";
import { count, sqlId } from "./ebatt-539-local-d1";
import { check, failRemaining } from "./ebatt-547-probe";
import { CREDIT_COSTS } from "../../src/lib/credits/types";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export const BROWSER_LEGS = {
  b1: "RA-547B1 (browser) the Assemble dialog shows Missing, IEEE 485 and 3 credits; Cancel closes it; nothing charged or filed",
  b2: "RA-547B2 (browser) confirm shows 'Project package assembled', charges 3 credits once, files one package; E6 complete after reload",
  b3: "RA-547B3 (browser) Regenerate on the S3 INSTALL POSTs a rendered PDF: 200, current_rev 2, rev-2 file_size_bytes > 1000, download starts %PDF-, toast 'Regenerated <docNumber>'",
} as const;

const COST = CREDIT_COSTS.project_package;
const UI_TIMEOUT_MS = 15_000;
/** J9 allows 60 s for the assemble round trip (compose + R2 + charge on the preview). */
const ASSEMBLE_TIMEOUT_MS = 60_000;
const OPEN_BUTTON = /Assemble project package/i;
/** A real Pro render is kilobytes; the removed placeholder was 23 bytes. */
const MIN_RENDERED_BYTES = 1000;
const REGENERATED_REV = 2;

export interface BrowserAssembleOpts {
  baseUrl: string;
  /** The FIXTURE owner's session id. */
  session: string;
  /** Project Q, created by RA-547l and cleaned by RA-547z. */
  project: string;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The signed-in user's total credits, as J9 reads it; null on any non-200 or shape miss. */
async function pageBalance(page: Page): Promise<number | null> {
  const res = await page.request.get("/api/credits/balance");
  if (!res.ok()) return null;
  const json = (await res.json()) as { balance?: { total_credits?: unknown } };
  return typeof json.balance?.total_credits === "number" ? json.balance.total_credits : null;
}

function packagesFiled(q: string): number {
  return count(`SELECT COUNT(*) AS n FROM doc_register WHERE project_id = ${sqlId(q)} AND doc_type = 'PROJECT_PACKAGE' AND current_status != 'S5'`);
}

/** Loads Q and opens the dialog; networkidle first so the click lands after hydration. */
async function openDialog(page: Page, q: string): Promise<void> {
  await page.goto(`/projects/${encodeURIComponent(q)}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: OPEN_BUTTON }).click();
  await page.getByRole("dialog").waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
}

async function legB1(page: Page, q: string): Promise<boolean> {
  const before = await pageBalance(page);
  await openDialog(page, q);
  const text = await page.getByRole("dialog").innerText();
  const whileOpen = await pageBalance(page);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: UI_TIMEOUT_MS });
  const open = await page.getByRole("dialog").count();
  const after = await pageBalance(page);
  const filed = packagesFiled(q);
  const listed = /missing/i.test(text) && /IEEE 485/i.test(text) && new RegExp(`${COST}\\s*credits`, "i").test(text);
  return check(BROWSER_LEGS.b1, listed && before !== null && whileOpen === before && after === before && open === 0 && filed === 0,
    `dialog lists missing/IEEE 485/${COST} credits ${listed}; balance ${before} -> ${whileOpen} -> ${after}; ` +
      `dialogs after Cancel ${open}; packages ${filed} (want true, unchanged, 0, 0); dialog text ${JSON.stringify(text.slice(0, 200))}`);
}

async function legB2(page: Page, q: string): Promise<void> {
  const before = await pageBalance(page);
  await openDialog(page, q);
  await page.getByRole("dialog").getByRole("button", { name: /assemble from what is saved/i }).click();
  const status = page.getByRole("status").filter({ hasText: /Project package assembled/ });
  let statusText: string;
  try {
    await status.waitFor({ state: "visible", timeout: ASSEMBLE_TIMEOUT_MS });
    statusText = await status.innerText();
  } catch (err) {
    const alert = await page.getByRole("dialog").getByRole("alert").allInnerTexts();
    statusText = `(no status line within ${ASSEMBLE_TIMEOUT_MS / 1000} s: ${message(err)}; alert ${JSON.stringify(alert)})`;
  }
  const after = await pageBalance(page);
  const filed = packagesFiled(q);
  await page.reload({ waitUntil: "networkidle" });
  const e6 = await page.locator("#phase-E6").getAttribute("data-status");
  const want = before === null ? null : before - COST;
  check(BROWSER_LEGS.b2, /Project package assembled/.test(statusText) && want !== null && after === want && filed === 1 && e6 === "complete",
    `status ${JSON.stringify(statusText)}; balance ${before} -> ${after} (want ${want}; the owner's 10-credit row must still hold >= ${COST}); ` +
      `packages ${filed} (want 1); #phase-E6 data-status ${e6} (want complete)`);
}

/** Launches Chromium signed in as the owner, runs `body`, FAILs `legs` if it crashes. */
async function withOwnerPage(
  opts: Pick<BrowserAssembleOpts, "baseUrl" | "session">,
  legs: readonly string[],
  body: (page: Page) => Promise<void>,
): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: opts.baseUrl });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: opts.session, url: opts.baseUrl }]);
    await body(await context.newPage());
  } catch (err) {
    failRemaining(legs, `browser leg crashed: ${message(err)}`);
  } finally {
    await browser.close();
  }
}

/** RA-547B1 then B2 on Q. B2 never skips: a B1 failure FAILs it as a precondition. */
export async function browserAssembleLegs(opts: BrowserAssembleOpts): Promise<void> {
  await withOwnerPage(opts, [BROWSER_LEGS.b1, BROWSER_LEGS.b2], async (page) => {
    const b1 = await legB1(page, opts.project);
    if (b1) await legB2(page, opts.project);
    else failRemaining([BROWSER_LEGS.b2], "precondition RA-547B1 failed");
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** RA-547B3 on R: the client renders the Pro INSTALL PDF, POSTs it, and a real revision lands. */
export async function browserRegenerateLeg(
  opts: BrowserAssembleOpts & { doc: { id: string; docNumber: string } },
): Promise<void> {
  const { project: r, doc } = opts;
  await withOwnerPage(opts, [BROWSER_LEGS.b3], async (page) => {
    await page.goto(`/projects/${encodeURIComponent(r)}`, { waitUntil: "networkidle" });
    const posted = page.waitForResponse(
      (res) => res.request().method() === "POST" && res.url().endsWith("/regenerate"),
      { timeout: ASSEMBLE_TIMEOUT_MS },
    );
    await page.getByRole("button", { name: new RegExp(`^Regenerate ${escapeRegExp(doc.docNumber)} — free`) }).click();
    const status = (await posted).status();
    const toast = page.getByText(`Regenerated ${doc.docNumber}`);
    const toastShown = await toast.first().waitFor({ state: "visible", timeout: UI_TIMEOUT_MS })
      .then(() => true, () => false);
    const rev = count(`SELECT current_rev AS n FROM doc_register WHERE id = ${sqlId(doc.id)}`);
    const size = count(`SELECT file_size_bytes AS n FROM doc_versions WHERE doc_id = ${sqlId(doc.id)} AND rev_number = ${REGENERATED_REV}`);
    const dl = await page.request.get(`/api/v1/doc-register/${encodeURIComponent(doc.id)}/download?projectId=${encodeURIComponent(r)}`);
    const head = (await dl.body()).subarray(0, 5).toString("latin1");
    check(BROWSER_LEGS.b3, status === 200 && rev === REGENERATED_REV && size > MIN_RENDERED_BYTES && head === "%PDF-" && toastShown,
      `POST regenerate → ${status}; current_rev ${rev}; rev-${REGENERATED_REV} file_size_bytes ${size}; download ${dl.status()} ` +
        `starts ${JSON.stringify(head)}; toast shown ${toastShown} (want 200, ${REGENERATED_REV}, > ${MIN_RENDERED_BYTES}, "%PDF-", true)`);
  });
}
