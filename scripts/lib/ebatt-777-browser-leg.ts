/**
 * Leg RA-777B for the EBATT-777 §8.A probe (scripts/verify-ebatt-777-extraction-failure-reason.ts).
 * Split out only to keep that probe under the file-length cap; it is part of the same §8.A
 * artefact and has no other caller (precedent scripts/lib/ebatt-544-browser-leg.ts).
 *
 * RA-777B (RA777_DUMMY_KEY=1 RA777_BROWSER=1) drives the real Cosmic Assistant page in Playwright
 * Chromium (`PW_CHANNEL=chrome` fallback) against a preview started with the EBATT-544 dummy key. It
 * creates its own project Q, uploads one PDF, and asserts that the message the Assistant posts and
 * the rendered page carry eBatt's `provider_auth` sentence beside the Upload ID, and no provider
 * text (#1125). Every chat request is recorded, then aborted in the browser, so no model call runs
 * and no `ai_threads` row is written; the leg asserts that too, which keeps RA-777z's project delete
 * clear of that FK. The helpers are copied from the RA-544B leg, which does not export them.
 * Every id interpolated into SQL passes `sqlId` first.
 */
import type { Page } from "@playwright/test";
import type { LegVerdict } from "./probe-kit";
import { probeFetch } from "./probe-fetch";
import { count, d1, sqlId } from "./ebatt-539-local-d1";
import { PDF, PROVIDER_TEXT } from "./ebatt-544-extraction-legs";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { failureSentence } from "../../src/lib/project-documents/extraction-failure";

// Untyped wire JSON: the leg probes optional paths and prints what it finds.
type Json = Record<string, any>;

const UPLOAD_TIMEOUT_MS = 30_000;
// The hook polls /status for up to 60 s before the Assistant posts.
const CHAT_WAIT_MS = 90_000;
const READY_TIMEOUT_MS = 30_000;
const CHAT_POLL_MS = 500;
const PREVIEW_CHARS = 300;
const CONTEXT_CHARS = 60;
const HTTP_CREATED = 201;
const UPLOAD_PATH = "/api/v1/project-documents/upload";
const CHAT_PATH = "/api/v1/ai/chat";
const FILE_NAME = "ra-777.pdf";
const SENTENCE = failureSentence("provider_auth");
const SENTENCE_WORD = "misconfigured";

export interface Ra777BrowserOpts {
  baseUrl: string;
  session: string;
  /** Records the probe's project Q for RA-777z cleanup. */
  trackProject(id: string): void;
  /** Records an upload id for RA-777z cleanup. */
  trackUpload(id: string): void;
}

function cookie(opts: Ra777BrowserOpts): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}`;
}

/** Every PROVIDER_TEXT match in `text`, each with context, prefixed by where it was found. */
function leaks(where: string, text: string): string[] {
  const all = new RegExp(PROVIDER_TEXT.source, "gi");
  return [...text.matchAll(all)].map((m) => {
    const at = m.index ?? 0;
    const around = text.slice(Math.max(0, at - CONTEXT_CHARS), at + m[0].length + CONTEXT_CHARS);
    return `${where}: ${JSON.stringify(m[0])} in ${JSON.stringify(around)}`;
  });
}

/** POST /api/v1/projects; returns Q's id, or the failure detail. */
async function createProject(opts: Ra777BrowserOpts): Promise<{ id: string } | { error: string }> {
  const res = await probeFetch(`${opts.baseUrl}/api/v1/projects`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: cookie(opts) },
    body: JSON.stringify({ name: `EBATT-777 RA-B ${new Date().toISOString()}` }),
  }, { retries: 0, label: "RA-777B project" });
  let id: unknown;
  try {
    id = (JSON.parse(res.text) as Json)?.result?.project?.id;
  } catch {
    // A non-JSON body (an HTML error page) — reported through the status and text below.
    id = undefined;
  }
  if (res.status === HTTP_CREATED && typeof id === "string" && id !== "") return { id };
  return { error: `project create ${res.status} ${res.text.slice(0, PREVIEW_CHARS)}` };
}

/** Waits for a recorded chat request body that contains `needle`. */
async function waitForChatBody(page: Page, bodies: string[], needle: string): Promise<string | null> {
  const deadline = Date.now() + CHAT_WAIT_MS;
  while (Date.now() < deadline) {
    const hit = bodies.find((b) => b.includes(needle));
    if (hit !== undefined) return hit;
    await page.waitForTimeout(CHAT_POLL_MS);
  }
  return null;
}

/** Opens the Assistant for Q, uploads the PDF, and returns the upload id or a failure detail. */
async function uploadThroughPage(page: Page, opts: Ra777BrowserOpts, Q: string): Promise<{ id: string } | { error: string }> {
  const uploaded = page.waitForResponse(
    (r) => new URL(r.url()).pathname === UPLOAD_PATH && r.request().method() === "POST",
    { timeout: UPLOAD_TIMEOUT_MS },
  );
  // Handled here so a failed goto/wait below cannot leave this promise rejecting unobserved.
  uploaded.catch(() => undefined);
  await page.goto(`/ai-assistant?projectId=${encodeURIComponent(Q)}`, { waitUntil: "load" });
  await page.getByRole("button", { name: "Upload project document" }).waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
  // The server-rendered button is already enabled, so "enabled" does not prove hydration. React
  // attaches a `__reactProps$…` key to the input once its onChange is live; a pre-hydration
  // setInputFiles would be lost, and a retry would cost one of the 5 uploads/hour.
  await page.waitForFunction(
    () => {
      const input = document.querySelector('input[type="file"]');
      return input !== null && Object.keys(input).some((k) => k.startsWith("__reactProps"));
    },
    undefined,
    { timeout: READY_TIMEOUT_MS },
  );
  await page.locator('input[type="file"]').setInputFiles({ name: FILE_NAME, mimeType: "application/pdf", buffer: Buffer.from(PDF) });
  const res = await uploaded;
  const text = await res.text();
  let up: Json = {};
  try {
    up = ((JSON.parse(text) as Json)?.result ?? {}) as Json;
  } catch {
    // A non-JSON body — reported through the status and text below.
    up = {};
  }
  if (typeof up.uploadId !== "string" || !up.uploadId) return { error: `upload ${res.status()} ${text.slice(0, PREVIEW_CHARS)}` };
  sqlId(up.uploadId);
  opts.trackUpload(up.uploadId); // before any check, so RA-777z deletes it whatever happens next
  if (up.status === "pending") return { error: "the preview has no ANTHROPIC_API_KEY (dummy-key preview required, see RA-777F)" };
  if (up.status !== "extracting") return { error: `upload status=${up.status} ${text.slice(0, PREVIEW_CHARS)}` };
  return { id: up.uploadId };
}

/** (a)-(d): the posted message and the page carry the sentence and the id, no provider text, no thread row. */
async function checkAfterUpload(page: Page, Q: string, uploadId: string, bodies: string[]): Promise<LegVerdict> {
  const needle = `but extraction failed. Upload ID: ${uploadId}.`;
  const body = await waitForChatBody(page, bodies, needle);
  if (body === null) {
    const seen = bodies.map((b, i) => `#${i} ${b.slice(0, PREVIEW_CHARS)}`).join(" | ");
    return `no chat request containing ${JSON.stringify(needle)} within ${CHAT_WAIT_MS / 1000} s; ${bodies.length} chat bodies: ${seen}`;
  }
  const pageText = await page.locator("body").innerText();
  const failed: string[] = [];
  // The body is JSON, so the sentence's apostrophes arrive unescaped and match as written.
  if (!body.includes(SENTENCE)) failed.push(`(a) chat body lacks the provider_auth sentence: ${body.slice(0, PREVIEW_CHARS)}`);
  if (!pageText.includes(SENTENCE_WORD) || !pageText.includes(`Upload ID: ${uploadId}`)) {
    failed.push(`(b) page text lacks "${SENTENCE_WORD}" or "Upload ID: ${uploadId}": ${pageText.slice(0, PREVIEW_CHARS)}`);
  }
  const found = [...leaks("chat body", body), ...leaks("page", pageText)];
  if (found.length > 0) failed.push(`(c) provider text: [${found.join("; ")}]`);
  const rows = count(`SELECT COUNT(*) AS n FROM ai_threads WHERE project_context_id = ${sqlId(Q)}`);
  if (rows !== 0) failed.push(`(d) ai_threads for Q=${rows}`);
  return failed.length === 0 ? null : failed.join(" ");
}

/** Records every upload row filed under Q, in case the upload response itself was missed. */
function sweepUploads(opts: Ra777BrowserOpts, Q: string): void {
  for (const row of d1(`SELECT id FROM project_document_uploads WHERE project_id = ${sqlId(Q)}`)) {
    opts.trackUpload(String(row.id));
  }
}

/** RA-777B: the Assistant posts eBatt's sentence for the stored code, and it is on the page. */
export async function ra777B(opts: Ra777BrowserOpts): Promise<LegVerdict> {
  if (!opts.session) return "E2E_SESSION_COOKIE is empty (run the seed first)";
  const project = await createProject(opts);
  if ("error" in project) return project.error;
  const Q = project.id;
  sqlId(Q);
  opts.trackProject(Q);

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: opts.baseUrl });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: opts.session, url: opts.baseUrl }]);
    const page = await context.newPage();
    // Registered before goto: every chat request is recorded, then aborted, so no model call runs.
    const bodies: string[] = [];
    await page.route((url) => url.pathname === CHAT_PATH, async (route) => {
      bodies.push(route.request().postData() ?? "");
      await route.abort();
    });
    const upload = await uploadThroughPage(page, opts, Q);
    if ("error" in upload) return upload.error;
    return await checkAfterUpload(page, Q, upload.id, bodies);
  } finally {
    await browser.close();
    sweepUploads(opts, Q);
  }
}
