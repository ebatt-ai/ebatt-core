/**
 * EBATT-771 §8.A Runtime Acceptance — "Create RFQ" keeps its project (walkthrough Q1).
 *
 * Why: the project page's E5 "Create RFQ" opens /quotes/new?projectId=<A>, but NewQuoteClient
 * never read the parameter, so every RFQ made from a project was stored with project_id NULL and
 * never reached that project's Quotes card. The form now builds its create body with
 * src/lib/quotes/new-quote-body.ts; this probe posts bodies from the same builders to a real
 * opennext/workerd preview and reads them back.
 *
 * Default legs (browser-free; each prints `PASS  RA-771x` / `FAIL  RA-771x`; exit 1 on any FAIL):
 *   RA-771a  POST /api/v1/projects { name: "RA-771 project" } → 201 with a UUID (project A).
 *   RA-771b  the create body with readProjectIdParam(A) → 201; GET /api/v1/quotes/<id> → projectId A.
 *   RA-771c  GET /projects/A → 200; the HTML holds data-testid="quotes-card" and the linked title.
 *   RA-771d  the bare body (readProjectIdParam(null)) has no projectId key → 201; GET → projectId
 *            null; the /projects/A HTML does not hold the bare title.
 *   RA-771e  falsifier: an unowned project UUID → 404 "Project not found"; no row with that title
 *            in GET /api/v1/quotes?limit=100.
 *
 * What the default legs do not prove: that the page calls the builder. They prove the body the
 * shared builder produces is stored with its project on workerd and listed on the real project
 * page. The browser legs (Q1_BROWSER=1, tester-run) and unit case 6 prove the page sends it:
 *   RA-771B1  /quotes/new?projectId=A shows new-quote-project-link (href /projects/A); saving sends a
 *             POST whose body carries projectId A; the page reaches /quotes/<id>; GET → projectId A.
 *   RA-771B2  /projects/A's quotes-card contains the browser RFQ's title.
 *   RA-771B3  bare /quotes/new shows no project line; the POST body has no projectId; GET → null.
 * With the client hunk reverted, B1 and B2 go red.
 *
 * Never self-skips: a missing E2E_SESSION_COOKIE fails every leg, and a leg whose prerequisite
 * (project A, or the browser RFQ's id) is missing fails and names it. Isolation: the probe creates
 * its own project and RFQs and never writes E2E_PROJECT_ID. Every request uses probeFetch with
 * retries: 0. No Origin header is sent (the preview rewrites a same-origin Origin).
 *
 * Usage (local D1 seeded with scripts/seed-runtime-acceptance-e2e.ts, `npm run preview` on 8788):
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-771-rfq-keeps-project
 *   Q1_BROWSER=1 PW_CHANNEL=chrome BASE_URL=http://localhost:8788 npm run verify -- ebatt-771-rfq-keeps-project
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  buildCreateQuoteBody,
  buildQuoteFieldsBody,
  readProjectIdParam,
  type CreateQuoteBody,
  type NewQuoteFormValues,
} from "../src/lib/quotes/new-quote-body";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.Q1_BROWSER === "1";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const UI_TIMEOUT_MS = 15_000;
const QUOTE_LIST_LIMIT = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUOTES_PATH = "/api/v1/quotes";
const NEW_QUOTE_PATH = "/quotes/new";
const SAVED_QUOTE_PATH = /^\/quotes\/[^/]+$/;

const UNOWNED_PROJECT_ID = "00000000-0000-4000-8000-000000000771";
const LINKED_TITLE = "RA-771 linked RFQ";
const BARE_TITLE = "RA-771 bare RFQ";
const REFUSED_TITLE = "RA-771 refused RFQ";
const BROWSER_TITLE = "RA-771 browser RFQ";
const BROWSER_BARE_TITLE = "RA-771 browser bare";

const DEFAULT_LEG_IDS = ["771a", "771b", "771c", "771d", "771e"];
const BROWSER_LEG_IDS = ["771B1", "771B2", "771B3"];

const probe = createProbe("EBATT-771");

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
  text: string;
}

/** One request as the fixture user; a non-JSON body (an HTML page) leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-771 ${method} ${path}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML page or an error page: legs assert on the status or the raw text instead.
    json = null;
  }
  return { status: res.status, json, text: res.text };
}

/** The form's values with only a title typed in (NewQuoteClient's initial state). */
function formValues(title: string): NewQuoteFormValues {
  return {
    title,
    chemistry: "",
    systemVoltage: "",
    minCapacityAh: "",
    quantity: "1",
    deliveryRegion: "",
    urgency: "standard",
    requirementsText: "",
  };
}

/** The body the form POSTs for `title` with `?projectId=` = `raw`. */
function createBody(title: string, raw: string | null): CreateQuoteBody {
  return buildCreateQuoteBody(buildQuoteFieldsBody(formValues(title)), readProjectIdParam(raw));
}

/** The stored quote's projectId, or a reason the read failed. */
async function storedProjectId(id: string): Promise<{ projectId?: string | null; reason?: string }> {
  const r = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(id)}`);
  const quote = r.json?.result?.quote;
  if (r.status !== HTTP_OK || !quote) return { reason: `GET quote ${id} → ${r.status}` };
  return { projectId: quote.projectId ?? null };
}

/** POST a create body; returns the new id or a reason. */
async function postQuote(body: CreateQuoteBody): Promise<{ id?: string; reason?: string }> {
  const r = await call("POST", QUOTES_PATH, body);
  const id = r.json?.result?.id;
  if (r.status !== HTTP_CREATED || typeof id !== "string") return { reason: `POST quote → ${r.status}` };
  return { id };
}

async function projectPage(a: string): Promise<Resp> {
  return call("GET", `/projects/${encodeURIComponent(a)}`);
}

async function defaultLegs(): Promise<string> {
  let a = "";
  await probe.leg("771a", async (): Promise<LegVerdict> => {
    const r = await call("POST", "/api/v1/projects", { name: "RA-771 project" });
    const id = r.json?.result?.project?.id;
    if (r.status !== HTTP_CREATED) return `POST project → ${r.status}`;
    if (typeof id !== "string" || !UUID_RE.test(id)) return `result.project.id is not a UUID: ${String(id)}`;
    a = id;
    return null;
  });
  const noA = "prerequisite RA-771a (project A) failed";

  await probe.leg("771b", async (): Promise<LegVerdict> => {
    if (!a) return noA;
    const created = await postQuote(createBody(LINKED_TITLE, a));
    if (!created.id) return created.reason ?? "no id";
    const stored = await storedProjectId(created.id);
    if (stored.reason) return stored.reason;
    return stored.projectId === a ? null : `stored projectId ${String(stored.projectId)}, expected A`;
  });

  await probe.leg("771c", async (): Promise<LegVerdict> => {
    if (!a) return noA;
    const r = await projectPage(a);
    if (r.status !== HTTP_OK) return `GET /projects/A → ${r.status}`;
    if (!r.text.includes('data-testid="quotes-card"')) return "HTML has no quotes-card";
    return r.text.includes(LINKED_TITLE) ? null : `HTML does not hold "${LINKED_TITLE}"`;
  });

  await probe.leg("771d", async (): Promise<LegVerdict> => {
    if (!a) return noA;
    const body = createBody(BARE_TITLE, null);
    if (JSON.stringify(body).includes("projectId")) return "bare body carries projectId";
    const created = await postQuote(body);
    if (!created.id) return created.reason ?? "no id";
    const stored = await storedProjectId(created.id);
    if (stored.reason) return stored.reason;
    if (stored.projectId !== null) return `bare RFQ stored with projectId ${String(stored.projectId)}`;
    const page = await projectPage(a);
    if (page.status !== HTTP_OK) return `GET /projects/A → ${page.status}`;
    return page.text.includes(BARE_TITLE) ? `project A's page lists "${BARE_TITLE}"` : null;
  });

  await probe.leg("771e", async (): Promise<LegVerdict> => {
    const r = await call("POST", QUOTES_PATH, createBody(REFUSED_TITLE, UNOWNED_PROJECT_ID));
    if (r.status !== HTTP_NOT_FOUND) return `unowned project POST → ${r.status}, expected 404`;
    const message = r.json?.error?.message;
    if (message !== "Project not found") return `error.message ${String(message)}`;
    const list = await call("GET", `${QUOTES_PATH}?limit=${QUOTE_LIST_LIMIT}`);
    const quotes: Json[] | undefined = list.json?.result?.quotes;
    if (list.status !== HTTP_OK || !Array.isArray(quotes)) return `GET quotes list → ${list.status}`;
    const stored = quotes.filter((q) => q.title === REFUSED_TITLE).length;
    return stored === 0 ? null : `${stored} row(s) titled "${REFUSED_TITLE}" stored`;
  });
  return a;
}

/** RA-771B1–B3. Each fails on its prerequisite when the default legs did not produce project A. */
async function browserLegs(a: string): Promise<void> {
  if (!a) {
    for (const id of BROWSER_LEG_IDS) probe.fail(id, "prerequisite RA-771a (project A) failed");
    return;
  }
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    // The app's service worker answers same-origin /api/ GETs; blocking it keeps captures honest.
    const context = await browser.newContext({ baseURL: BASE_URL, serviceWorkers: "block" });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    const posts: Json[] = [];
    // Registered before goto so no POST can be missed.
    page.on("request", (req) => {
      if (req.method() === "POST" && new URL(req.url()).pathname === QUOTES_PATH) {
        posts.push((req.postDataJSON() ?? {}) as Json);
      }
    });

    /** Fills the title, saves, and returns the captured body and the stored projectId. */
    async function save(title: string): Promise<{ body?: Json; projectId?: string | null; reason?: string }> {
      const before = posts.length;
      await page.getByPlaceholder("e.g., 48V VRLA Battery Pack for Substation").fill(title);
      await page.getByRole("button", { name: "Create Quote Request" }).click();
      // /quotes/new itself matches /quotes/<x>, so wait for a path that is not the form's own.
      await page.waitForURL((url) => SAVED_QUOTE_PATH.test(url.pathname) && url.pathname !== NEW_QUOTE_PATH, {
        timeout: UI_TIMEOUT_MS,
      });
      const body = posts[before];
      if (!body) return { reason: `no POST ${QUOTES_PATH} captured` };
      const id = new URL(page.url()).pathname.split("/").pop() ?? "";
      const stored = await storedProjectId(id);
      return stored.reason ? { body, reason: stored.reason } : { body, projectId: stored.projectId };
    }

    await probe.leg("771B1", async (): Promise<LegVerdict> => {
      await page.goto(`${NEW_QUOTE_PATH}?projectId=${encodeURIComponent(a)}`);
      const line = page.getByTestId("new-quote-project-link");
      await line.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
      const href = await line.locator("a").getAttribute("href");
      if (href !== `/projects/${a}`) return `project link href ${String(href)}`;
      const saved = await save(BROWSER_TITLE);
      if (saved.body?.projectId !== a) return `captured POST projectId ${String(saved.body?.projectId)}`;
      if (saved.reason) return saved.reason;
      return saved.projectId === a ? null : `stored projectId ${String(saved.projectId)}, expected A`;
    });

    await probe.leg("771B2", async (): Promise<LegVerdict> => {
      await page.goto(`/projects/${encodeURIComponent(a)}`);
      const card = page.getByTestId("quotes-card");
      await card.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
      const text = (await card.textContent()) ?? "";
      return text.includes(BROWSER_TITLE) ? null : `quotes-card does not contain "${BROWSER_TITLE}"`;
    });

    await probe.leg("771B3", async (): Promise<LegVerdict> => {
      await page.goto(NEW_QUOTE_PATH);
      await page.getByRole("button", { name: "Create Quote Request" }).waitFor({ timeout: UI_TIMEOUT_MS });
      const lines = await page.getByTestId("new-quote-project-link").count();
      if (lines !== 0) return `bare form shows ${lines} project line(s)`;
      const saved = await save(BROWSER_BARE_TITLE);
      if (!saved.body || "projectId" in saved.body) return "captured bare POST carries projectId (or none captured)";
      if (saved.reason) return saved.reason;
      return saved.projectId === null ? null : `bare RFQ stored with projectId ${String(saved.projectId)}`;
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-771 "Create RFQ" keeps its project against ${BASE_URL}${BROWSER ? " (Q1_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of BROWSER ? [...DEFAULT_LEG_IDS, ...BROWSER_LEG_IDS] : DEFAULT_LEG_IDS) probe.fail(id, detail);
    return;
  }
  const a = await defaultLegs();
  if (BROWSER) {
    try {
      await browserLegs(a);
    } catch (err) {
      // A launch failure (no Chromium) fails every browser leg not yet recorded; never a skip.
      probe.fail("771B", `browser legs aborted: ${errorText(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => probe.fail("771-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
