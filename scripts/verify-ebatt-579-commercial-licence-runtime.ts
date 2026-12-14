/**
 * EBATT-579 §8.A Runtime Acceptance — POST /api/v1/commercial-licence/enquiries and
 * GET /commercial-licence on a REAL Workers preview.
 *
 * WHY. src/__tests__/api/commercial-licence-enquiry-route.test.ts mocks the ERPNext client and runs
 * in Node. Only a preview shows that the route is in the Worker build, that validation, the
 * no-echo rule and the per-IP limiter behave the same on workerd, and that a preview with no
 * credentials for the CRM selected by LEAD_CRM_TARGET refuses the enquiry with a visible 503
 * instead of reporting success.
 *
 * Legs (browser-free; no session; API legs a–d first, then two anonymous GET /commercial-licence,
 * one with no cookie and one with ui=legacy, judged by legs e–i on both variants):
 *   RA-579a  malformed JSON, a bad email, an unknown key (all JSON) → 400; the enquiry as
 *            text/plain → 415. Each: error.type validation_error, no error.details, no nonce.
 *            Invalid bodies do not use up the rate allowance.
 *   RA-579b  POST the enquiry. 503 "Service temporarily unavailable" = credentials ABSENT (PASS,
 *            and the "NOT proven" notice is printed); 200 received:true = LIVE (PASS, RA-579c reads
 *            it back). Anything else FAILs, and RA-579c/d then FAIL too: a broken b never becomes
 *            a silent SKIP.
 *   RA-579c  LIVE ONLY. Reads the record and its Comment back from the CRM that LEAD_CRM_TARGET
 *            selects, with the probe's own credentials, checks the paragraph survived, then
 *            deletes what it read (Frappe CRM: the CRM Lead and its Comments; ERPNext: the Lead
 *            and its Comments). ABSENT → SKIP (delivery not proven). LIVE but the probe has no
 *            credentials for that target → FAIL ("delivered but unverifiable").
 *   RA-579d  ABSENT ONLY. Two more POSTs, then a third: exactly [503, 503, 429] (3 admitted per
 *            hour, RA-579b's included), Retry-After ≥ 1. LIVE → SKIP (would write two more
 *            Comments to the production CRM).
 *   RA-579e  both GETs → 200 with <html data-ui="cosmic"> / "legacy", exactly one <main>, the page's
 *            only <h1> inside it is H1, and the <h2> texts inside <main> are H2S.
 *   RA-579f  the <p> texts inside <main>, decoded and whitespace-collapsed, are PARAGRAPHS in order.
 *   RA-579g  the three <table>s inside <main>, as TAG/scope:text rows with their captions, are TABLES.
 *   RA-579h  the only <title> outside SVG is TITLE; the meta description and canonical are the page's.
 *   RA-579i  one <form> inside <main>: <label> texts are LABELS, each `for` names a required <input>
 *            or <textarea>, one <button type="submit"> reads SUBMIT; and the text inside <main> has
 *            no "is open source", no U+00AE, no "licensing@".
 *
 * Every <script> is removed before the page legs parse HTML, as RA-574 does: the RSC flight payload
 * repeats the copy. The pinned strings are spec §4.4, written out by hand (importing them from the
 * page would pin nothing), except the `ee/` cells and the hosted third cell, which are EBATT-881
 * §5 Sprint 2 (PRD §5.2); the HTML helpers are copied from verify-ebatt-574, which exports nothing.
 *
 * In CI the preview's .dev.vars carries no ERPNext or CRM **API secret** (its CRM_URL var alone
 * cannot write), so the enquiry is exercised only up to the selected client boundary. Delivery to
 * the CRM selected by LEAD_CRM_TARGET is proven ONLY by live mode, run by an operator after deploy
 * (SPEC §8.A) — never CI, because a live run writes to the production CRM and may fire automations
 * before the cleanup delete.
 *
 * Every POST is one probeFetch with retries: 0 (non-idempotent; probe-fetch.ts). Only a local
 * preview POST carries a per-run cf-connecting-ip, so the run has its own bucket when the preview
 * passes the header through. Any other host omits it: Cloudflare's edge rejects a client-supplied
 * cf-connecting-ip with 403 error code 1000 before the Worker runs. A SECOND run on the same
 * preview within the hour gets a 429: run the probe once per fresh preview.
 *
 * Legs print `PASS  RA-579<x>` / `FAIL  RA-579<x>` / `SKIP  RA-579<x> — <reason>` (two spaces:
 * scripts/ra-floor-guard.sh counts `PASS  RA-`; no floor edit). Exit 1 on any FAIL.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-579-commercial-licence-runtime
 * Live mode (operator only, after deploy): the same, with LEAD_CRM_TARGET=frappe-crm and CRM_URL /
 * CRM_API_KEY / CRM_API_SECRET in the probe's environment, or LEAD_CRM_TARGET=erpnext and
 * ERPNEXT_URL / ERPNEXT_API_KEY / ERPNEXT_API_SECRET. A live run writes to the production CRM, so
 * CI is never given those credentials.
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import {
  absentNotice,
  crmCommentDeletePath,
  crmCommentsPath,
  crmLeadDeletePath,
  crmLeadLookupPath,
  deliverySkipReason,
  enquiryPostHeaders,
  frappeCrmCredentials,
  isLocalBaseUrl,
  missingCredentialVars,
  readBackTarget,
} from "./lib/ebatt-579-probe-support";

export {};

type Outcome = [boolean, string];
type Skip = { skip: string };
type Mode = "absent" | "live" | "unknown";
type ErrorBody = { error?: { type?: string; message?: string; details?: unknown } };
type Page = { status: number; html: string };
type Variant = "cosmic" | "legacy";
type Element = { attrs: string; inner: string };
/** One variant's response: the document with scripts removed, and its single <main> (or null). */
type Served = { variant: Variant; page: Page | null; doc: string; main: string | null };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
/** The read-back target, chosen the same way the route chooses its write target. */
const TARGET = readBackTarget();
const PATH = "/api/v1/commercial-licence/enquiries";
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNSUPPORTED = 415;
const HTTP_TOO_MANY = 429;
const HTTP_UNAVAILABLE = 503;
const JSON_TYPE = "application/json";
const TEST_NET_3 = "203.0.113";
const HOST_OCTETS = 254;
const UNAVAILABLE_MESSAGE = "Service temporarily unavailable";
const PAGE_PATH = "/commercial-licence";
/** `COOKIE_NAME` in src/lib/flags/ui-flag.ts. Not imported: that module imports next/headers. */
const UI_COOKIE = "ui";

const nonce = crypto.randomUUID().slice(0, 8);
/** One TEST-NET-3 address for the whole run. Randomness is fine in a probe (not a unit test). */
const ip = `${TEST_NET_3}.${1 + Math.floor(Math.random() * HOST_OCTETS)}`;

const ENQUIRY = {
  name: `RA-579 probe ${nonce}`,
  company: `RA-579 probe company ${nonce}`,
  email: `ra-579-${nonce}@example.com`,
  message: `RA-579 paragraph ${nonce}: a branded configurator for dealers — AGPL §13 applies.`,
};

const ABSENT_NOTICE = absentNotice(TARGET);
const RESTART = "a 429 means an earlier run used this preview's bucket: restart the preview";
const DEPENDS_ON_B = "depends on RA-579b, which reached no known state";

// Spec §4.4, by hand: the same strings as the page's unit test.
const H1 = "Commercial licence";
const TITLE = "Commercial licence";
const DESCRIPTION = "Who needs a commercial licence for eBatt, what it grants, what it costs, and how to ask.";
const CANONICAL = "https://ebatt.ai/commercial-licence";
const H2S = [
  "Why this document exists", "Who needs a commercial licence", "What the licence grants",
  "What the licence does not grant", "Price list", "What the price does not include",
  "If you stop paying", "How to enquire",
];
/** Every <p> on the page, in document order. The form renders none until it is used. */
const PARAGRAPHS = [
  "eBatt's engineering core is published under an open-source licence, the GNU Affero General Public Licence version 3.0, so that any engineer can read the IEEE 485 implementation, check it against the standard, and disagree with it in public. That is the point: a battery sizing whose method you cannot inspect is a number you have to take on trust, and consulting engineers are not paid to take numbers on trust. The AGPL makes one demand in return, and it is the demand that brings most companies to this page: if you run a modified copy of the software as a service to anyone over a network, you must offer those users your modified source. For an engineering firm doing its own project work that obligation never bites; for a manufacturer embedding eBatt in a product, or a distributor running a branded portal for its dealers, it bites hard.",
  "The commercial licence removes it. You pay an annual fee; your modifications stay yours; the core stays open for everyone else.",
  "You need one if any of these describes what you intend to do.",
  "You do not need one to use ebatt.ai as a customer, to self-host the open core for your own internal engineering work, to modify it for that work, or to contribute improvements back to the project; the AGPL already gives you every one of those, free, and we would rather you took it than paid for something you do not need.",
  "We licence battery catalogue and discharge-curve data separately. The software licence does not cover it, because most of it is not ours to sublicense; it comes from manufacturers under their own terms.",
  "Exclusivity is not on this page, and it is not on this price list. Exclusivity in a defined field of use — DC power-system configurators for a named market, say — is a separate negotiation with its own fee, its own term and its own boundaries, because granting it costs us every other customer in that field. Ask, and we will quote it.",
  "Nor does the licence make eBatt liable for your engineering. The IEEE 485 compliance certificate carries the calculation engine version that produced it, and the adjudication record states which reading of the standard each figure follows, so a reviewer who doubts a number can trace it back to the clause and to the decision taken about that clause. The engineer who signs the design still owns it.",
  "The self-host price is for each instance. An instance is one production copy and one test copy, run for one company, one brand and one country; a second brand or a second country is a second instance at the same price. The price does not move with the number of users, quotes or calculations, and it is fixed for the first three years of your licence. Embedding eBatt in a product you sell, several instances under one agreement and exclusivity in a field are the OEM licence, which we quote.",
  "We quote development work separately, as a fixed-scope project with acceptance gates: building your configurator, importing your catalogue, integrating your quoting workflow. You pay for a phase when it meets the specification, not before.",
  "Three things follow. You keep the code we developed for you and you paid for. Your right to run the ee/ layer, and to keep your changes to the core private, ends with the licence. The open core stays free under the AGPL, so you can go on running it on the AGPL's terms, which means publishing the changes you serve to others.",
  "Tell us, in a paragraph, what you want to run and who will use it. That is enough to price it.",
  "You will get a written answer with a price, a term and the boundaries of the grant. No call is required to get a number.",
  "eBatt™ is a trademark of eBatt Limited. It is not yet registered.",
];
/** Each table, header row first, as TAG/scope:text. A corner cell is an empty <td>. */
const TABLES = [
  { caption: "Who needs a commercial licence", rows: [
    ["TD/:", "TH/col:Situation", "TH/col:Why the AGPL is a problem"],
    ["TH/row:1", "TD/:Run a branded eBatt instance for your customers, distributors or dealers, with changes you do not want to publish", "TD/:AGPL §13 requires you to offer your modified source to those users"],
    ["TH/row:2", "TD/:Embed the eBatt engines inside a product you sell under your own name", "TD/:Distribution under the AGPL carries the source obligation to your buyers"],
    ["TH/row:3", "TD/:Build a closed configurator for your own market — your catalogue, your workflow, your brand", "TD/:Your configuration and code changes would otherwise become public"],
    ["TH/row:4", "TD/:Use the proprietary ee/ layer: quote acceptance today, and commission routing (planned)", "TD/:ee/ is never published under the AGPL and has no open-source licence at all"],
    ["TH/row:5", "TD/:Use the eBatt name or mark on a product or portal", "TD/:The mark is not covered by any open-source licence"],
    ["TH/row:6", "TD/:Need a supported release, a response time and a named contact", "TD/:The open project offers neither"],
  ] },
  { caption: "What the licence grants", rows: [
    ["TD/:", "TH/col:Grant"],
    ["TH/row:Closed modifications", "TD/:Run and modify the eBatt core without the AGPL §13 obligation to publish your changes, for the instances named in your licence"],
    ["TH/row:The ee/ layer", "TD/:Licence to the proprietary features: quote acceptance today, and commission routing (planned)"],
    ["TH/row:Trademark", "TD/:Permission to state \"Powered by eBatt\" on your instance, under the trademark policy published with the repository"],
    ["TH/row:Support", "TD/:Six days of our time in your first two weeks, then a named contact and a stated reply time, with every release and security fix through the term"],
    ["TH/row:Release stream", "TD/:A supported release you can pin to, rather than the public main branch"],
    ["TH/row:Assurance", "TD/:The open core remains published under the AGPL regardless of what happens to your licence, so nothing you build on can be withdrawn from you"],
    ["TH/row:Continuity of the licensor", "TD/:Your licence is with eBatt Limited and its successors and assigns, so it survives any reorganisation of ours without you renegotiating it"],
  ] },
  { caption: "Price list", rows: [
    ["TH/col:Licence", "TH/col:Price", "TH/col:What it covers"],
    ["TH/row:Self-host commercial licence", "TD/:US$33,000 per year for each instance", "TD/:One instance you host, closed modifications, ee/ layer, support, trademark permission"],
    ["TH/row:Hosted white-label", "TD/:By quote", "TD/:One branded site we host and operate for you, your catalogue and branding, support. One flat annual fee for each branded site"],
    ["TH/row:OEM or field-of-use licence", "TD/:By quote", "TD/:Embedding in a product you sell; exclusivity in a defined field; multiple instances; custom development"],
  ] },
  { caption: "What the price does not include", rows: [
    ["TH/col:Not included", "TH/col:How you get it"],
    ["TH/row:Hosting and operating your instance", "TD/:You run it. If you would rather we did, that is the hosted white-label"],
    ["TH/row:Installation and set-up beyond your first two weeks", "TD/:Six days of our time in your first two weeks are included. After that, our time is quoted by the day before work starts"],
    ["TH/row:Custom development", "TD/:A fixed-scope project with acceptance gates, quoted separately"],
    ["TH/row:Battery catalogue and discharge-curve data", "TD/:Licensed separately, under the manufacturers' terms"],
    ["TH/row:Further instances, embedding or exclusivity", "TD/:The OEM or field-of-use licence, by quote"],
    ["TH/row:Battery engineering and reviewed designs", "TD/:Not part of a software licence. The engineer who signs a design owns it"],
  ] },
];
const LABELS = ["Name", "Company", "Email", "What do you want to run, and who will use it?"];
const SUBMIT = "Send Message";
const BANNED: ReadonlyArray<[string, RegExp]> = [
  ["is open source", /\bis open[- ]source\b/i],
  ["U+00AE", /®/],
  ["licensing@", /licensing@/i],
];

const HTML_UI = /<html\b[^>]*\bdata-ui="([a-z]+)"/;
const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const SVG = /<svg\b[\s\S]*?<\/svg>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const TAG = /<[^>]*>/g;
const CELL = /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** <input> is a void element, so elements() cannot match it. */
const INPUT = /<input\b([^>]*)>/gi;
const BUTTON = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;

const LEGS: Array<[string, string]> = [
  ["RA-579a", "bad bodies → 400 / text/plain → 415, validation_error, no details, no echo"],
  ["RA-579b", "the enquiry → 503 (credentials absent) or 200 received:true (live), no echo"],
  ["RA-579c", "live only: the Lead and the Comment carrying the paragraph read back, then deleted"],
  ["RA-579d", "absent only: two more POSTs then a third → [503, 503, 429], Retry-After ≥ 1"],
  ["RA-579e", "GET /commercial-licence → 200 on both variants, one <main>, its one <h1>, the eight <h2>s"],
  ["RA-579f", "the <p> elements inside <main> are the thirteen pinned paragraphs, in order"],
  ["RA-579g", "the four tables inside <main> are the pinned tables, captions and <th scope> included"],
  ["RA-579h", "<title>, meta description and canonical URL are the page's"],
  ["RA-579i", "one <form>: labels, required controls by for/id, one submit; no banned strings in <main>"],
];

const failures: string[] = [];
const skips: string[] = [];
let passed = 0;
let mode: Mode = "unknown";

const describeLeg = (leg: string): string => LEGS.find(([id]) => id === leg)?.[1] ?? "";

function check(leg: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${describeLeg(leg)} — ${detail}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

function skip(leg: string, reason: string): void {
  console.log(`SKIP  ${leg} — ${reason}`);
  skips.push(`${leg} — ${reason}`);
}

/** Runs one leg; a thrown error becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<Outcome | Skip>): Promise<void> {
  try {
    const out = await fn();
    if ("skip" in out) skip(id, out.skip);
    else check(id, out[0], out[1]);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * One POST to the enquiry endpoint. retries: 0 — a POST is not idempotent. A local preview gets
 * a per-run cf-connecting-ip; any other host omits it (Cloudflare's edge rejects it, 403 1000).
 */
function post(body: string, contentType: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}${PATH}`,
    { method: "POST", headers: enquiryPostHeaders(BASE_URL, ip, contentType), body },
    { retries: 0, label: "ebatt-579 RA-579 POST" },
  );
}

function parse(res: ProbeResponse): ErrorBody & { result?: { received?: unknown } } {
  try {
    return JSON.parse(res.text) as ErrorBody & { result?: { received?: unknown } };
  } catch {
    return {};
  }
}

const noEcho = (res: ProbeResponse): boolean => !res.text.includes(nonce);
const noDetails = (json: ErrorBody): boolean => Boolean(json.error) && !("details" in (json.error ?? {}));

/** RA-579a: one rejected request, judged on status, error type, details and echo. */
async function rejected(label: string, body: string, contentType: string, want: number): Promise<Outcome> {
  const res = await post(body, contentType);
  const json = parse(res);
  const ok = res.status === want && json.error?.type === "validation_error" && noDetails(json) && noEcho(res);
  const why = res.status === HTTP_TOO_MANY ? ` (${RESTART})` : "";
  return [ok, `${label} → ${res.status} ${JSON.stringify(json.error?.message ?? null)}${ok ? "" : ` details=${!noDetails(json)} echo=${!noEcho(res)}${why}`}`];
}

async function legA(): Promise<Outcome> {
  const results = [
    await rejected("not json", "not json", JSON_TYPE, HTTP_BAD_REQUEST),
    await rejected("bad email", JSON.stringify({ ...ENQUIRY, email: `bad-${nonce}` }), JSON_TYPE, HTTP_BAD_REQUEST),
    await rejected("unknown key", JSON.stringify({ ...ENQUIRY, extra: 1 }), JSON_TYPE, HTTP_BAD_REQUEST),
    await rejected("text/plain", JSON.stringify(ENQUIRY), "text/plain", HTTP_UNSUPPORTED),
  ];
  return [results.every(([ok]) => ok), results.map(([, d]) => d).join("; ")];
}

async function legB(): Promise<Outcome> {
  const res = await post(JSON.stringify(ENQUIRY), JSON_TYPE);
  const json = parse(res);
  if (!noEcho(res)) return [false, `${res.status}, response text echoes the nonce`];
  if (res.status === HTTP_UNAVAILABLE && json.error?.message === UNAVAILABLE_MESSAGE) {
    mode = "absent";
    console.log(ABSENT_NOTICE);
    return [true, `503 ${JSON.stringify(UNAVAILABLE_MESSAGE)} — credentials absent; delivery NOT proven`];
  }
  if (res.status === HTTP_OK && json.result?.received === true) {
    mode = "live";
    return [true, "200 received:true — live mode; RA-579c reads it back"];
  }
  const why = res.status === HTTP_TOO_MANY ? ` (${RESTART})` : "";
  return [false, `${res.status} ${JSON.stringify(json.error?.message ?? null)} — neither absent nor live${why}`];
}

type Creds = { url: string; auth: string };

function erpnextCreds(): Creds | null {
  const { ERPNEXT_URL: url, ERPNEXT_API_KEY: key, ERPNEXT_API_SECRET: secret } = process.env;
  if (!url || !key || !secret) return null;
  return { url: url.replace(/\/+$/, ""), auth: `token ${key}:${secret}` };
}

/** One ERPNext REST call with the probe's own credentials (the format of src/lib/erpnext/client.ts). */
async function erp(creds: Creds, method: "GET" | "DELETE", path: string): Promise<ProbeResponse> {
  return probeFetch(
    `${creds.url}${path}`,
    { method, headers: { Authorization: creds.auth, Accept: JSON_TYPE } },
    { retries: 0, label: `ebatt-579 RA-579c ${method} ${path.split("?")[0]}` },
  );
}

/** One Frappe CRM REST call; token auth as the route's client uses (`token KEY:SECRET`). */
async function crm(creds: Creds, method: "GET" | "DELETE", path: string): Promise<ProbeResponse> {
  return probeFetch(
    `${creds.url}${path}`,
    { method, headers: { Authorization: creds.auth, Accept: JSON_TYPE } },
    { retries: 0, label: `ebatt-579 RA-579c ${method} ${path.split("?")[0]}` },
  );
}

const ok2xx = (res: ProbeResponse): boolean => res.status >= HTTP_OK && res.status < 300;
const query = (filters: unknown[], fields: string[]): string =>
  `filters=${encodeURIComponent(JSON.stringify(filters))}&fields=${encodeURIComponent(JSON.stringify(fields))}`;

function rows<T>(res: ProbeResponse): T[] {
  const data = (JSON.parse(res.text) as { data?: T[] }).data;
  return Array.isArray(data) ? data : [];
}

type LeadRow = { name: string; lead_name?: string; company_name?: string };
type CommentRow = { name: string; content?: string };

/** RA-579c live read-back. Cleanup runs in `finally` once a Lead name is known. */
async function readBack(creds: Creds): Promise<Outcome> {
  const leadsRes = await erp(creds, "GET", `/api/resource/Lead?${query([["email_id", "=", ENQUIRY.email]], ["name", "lead_name", "company_name"])}`);
  if (!ok2xx(leadsRes)) return [false, `Lead lookup → ${leadsRes.status}`];
  const leads = rows<LeadRow>(leadsRes);
  if (leads.length === 0) return [false, `no Lead with email_id ${ENQUIRY.email}`];

  const verdict: string[] = [];
  let ok = leads.length === 1 && leads[0].lead_name === ENQUIRY.name && leads[0].company_name === ENQUIRY.company;
  verdict.push(`${leads.length} Lead(s) ${JSON.stringify(leads.map((l) => l.name))}${ok ? " match" : " — want exactly one with the probe's name and company"}`);
  try {
    for (const lead of leads) {
      const comments = await commentsOf(creds, lead.name);
      const carrying = comments.some((c) => (c.content ?? "").includes(ENQUIRY.message));
      if (lead === leads[0]) {
        ok = ok && carrying;
        verdict.push(carrying ? "a Comment carries the paragraph verbatim" : `none of ${comments.length} Comment(s) carries the paragraph verbatim`);
      }
      for (const c of comments) {
        const del = await erp(creds, "DELETE", `/api/resource/Comment/${encodeURIComponent(c.name)}`);
        if (!ok2xx(del)) throw new Error(`DELETE Comment ${c.name} → ${del.status}; remove Lead ${lead.name} by hand`);
      }
    }
  } finally {
    for (const lead of leads) {
      const del = await erp(creds, "DELETE", `/api/resource/Lead/${encodeURIComponent(lead.name)}`);
      if (!ok2xx(del)) {
        ok = false;
        verdict.push(`DELETE Lead ${lead.name} → ${del.status}; remove it by hand`);
      } else {
        verdict.push(`created and deleted Lead ${lead.name}`);
      }
    }
  }
  return [ok, verdict.join("; ")];
}

async function commentsOf(creds: Creds, leadName: string): Promise<CommentRow[]> {
  const filters = [["reference_doctype", "=", "Lead"], ["reference_name", "=", leadName]];
  const res = await erp(creds, "GET", `/api/resource/Comment?${query(filters, ["name", "content"])}`);
  if (!ok2xx(res)) throw new Error(`Comment lookup for ${leadName} → ${res.status}; remove Lead ${leadName} by hand`);
  return rows<CommentRow>(res);
}

type CrmLeadRow = { name: string; email?: string; organization?: string };

/**
 * RA-579c against Frappe CRM (production's target). Reads the CRM Lead whose `email` is the run
 * nonce and its timeline Comments, then deletes them in `finally`. Only rows the lookup returned
 * for this exact email are ever deleted. Deleting a CRM Lead also removes its self-assignment
 * ToDo, so that is not deleted separately.
 */
async function readBackFrappeCrm(creds: Creds): Promise<Outcome> {
  const lookup = await crm(creds, "GET", crmLeadLookupPath(ENQUIRY.email));
  if (!ok2xx(lookup)) return [false, `CRM Lead lookup → ${lookup.status}`];
  const found = rows<CrmLeadRow>(lookup).filter((l) => l.email === ENQUIRY.email);
  if (found.length === 0) return [false, `no CRM Lead with email ${ENQUIRY.email}`];

  const names = found.map((l) => l.name);
  const verdict: string[] = [];
  let ok = found.length === 1 && found[0].organization === ENQUIRY.company;
  verdict.push(`${found.length} CRM Lead(s) ${JSON.stringify(names)}${ok ? " match" : " — want exactly one with the probe's company"}`);
  const fileComments: Array<{ lead: string; comments: CommentRow[] }> = [];
  try {
    for (const lead of found) {
      const res = await crm(creds, "GET", crmCommentsPath(lead.name));
      if (!ok2xx(res)) {
        ok = false;
        verdict.push(`Comment lookup for ${lead.name} → ${res.status}`);
        continue;
      }
      const comments = rows<CommentRow>(res);
      fileComments.push({ lead: lead.name, comments });
      const carrying = comments.some((c) => (c.content ?? "").includes(ENQUIRY.message));
      if (lead === found[0]) {
        ok = ok && carrying;
        verdict.push(carrying ? "a Comment carries the paragraph verbatim" : `none of ${comments.length} Comment(s) carries the paragraph verbatim`);
      }
    }
  } finally {
    for (const { comments } of fileComments) {
      for (const c of comments) {
        const del = await crm(creds, "DELETE", crmCommentDeletePath(c.name));
        if (ok2xx(del)) verdict.push(`deleted Comment ${c.name}`);
        else {
          ok = false;
          verdict.push(`DELETE Comment ${c.name} → ${del.status}; remove it by hand`);
        }
      }
    }
    for (const lead of found) {
      const del = await crm(creds, "DELETE", crmLeadDeletePath(lead.name));
      if (ok2xx(del)) verdict.push(`deleted CRM Lead ${lead.name}`);
      else {
        ok = false;
        verdict.push(`DELETE CRM Lead ${lead.name} → ${del.status}; remove it by hand`);
      }
    }
  }
  return [ok, verdict.join("; ")];
}

async function legC(): Promise<Outcome | Skip> {
  if (mode === "absent") return { skip: deliverySkipReason(TARGET) };
  if (mode === "unknown") return [false, DEPENDS_ON_B];
  if (TARGET === "frappe-crm") {
    const creds = frappeCrmCredentials();
    if (!creds) {
      return [false, `delivered but unverifiable: RA-579b got 200, but the probe has no ${missingCredentialVars(TARGET).join(" / ")} to read the CRM Lead back (a CRM Lead may now exist for ${ENQUIRY.email})`];
    }
    return readBackFrappeCrm(creds);
  }
  const creds = erpnextCreds();
  if (!creds) {
    return [false, `delivered but unverifiable: RA-579b got 200, but the probe has no ${missingCredentialVars("erpnext").join(" / ")} to read it back (a Lead may now exist for ${ENQUIRY.email})`];
  }
  return readBack(creds);
}

async function legD(): Promise<Outcome | Skip> {
  if (mode === "live") return { skip: "would write two more Comments to the production CRM; covered by T9 and by every CI run" };
  if (mode === "unknown") return [false, DEPENDS_ON_B];
  const seen: ProbeResponse[] = [];
  for (let i = 0; i < 3; i += 1) seen.push(await post(JSON.stringify(ENQUIRY), JSON_TYPE));
  const statuses = seen.map((r) => r.status);
  const last = seen[seen.length - 1];
  const retryAfter = Number.parseInt(last.headers.get("retry-after") ?? "", 10);
  const ok =
    JSON.stringify(statuses) === JSON.stringify([HTTP_UNAVAILABLE, HTTP_UNAVAILABLE, HTTP_TOO_MANY]) &&
    retryAfter >= 1 &&
    seen.every(noEcho);
  return [ok, `statuses ${JSON.stringify(statuses)}, Retry-After ${JSON.stringify(last.headers.get("retry-after"))}, echo=${!seen.every(noEcho)}`];
}

/** One GET, never following a redirect; a transport failure is null and fails every page leg. */
async function get(path: string, cookie: string | null): Promise<Page | null> {
  const label = `GET ${path} ${cookie ?? "(no cookie)"}`;
  try {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { headers: cookie ? { cookie } : {}, redirect: "manual" },
      { retries: 0, label: `ebatt-579 ${label}` },
    );
    return { status: res.status, html: res.text };
  } catch (error) {
    console.log(`[§8.A] ${label} threw: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

const ok200 = (page: Page | null): page is Page => page?.status === HTTP_OK;
const statusOf = (page: Page | null): string => (page ? `status ${page.status}` : "no response");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Entities decoded in one left-to-right pass, so "&amp;#39;" stays "&#39;". */
function decode(s: string): string {
  return s.replace(ENTITY, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? whole;
    const hex = e[1] === "x" || e[1] === "X";
    return String.fromCodePoint(hex ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** What a reader sees of a fragment: comments and tags dropped, entities decoded, ASCII whitespace collapsed. */
const textOf = (fragment: string): string =>
  decode(fragment.replace(COMMENT, "").replace(TAG, "")).replace(/[ \t\r\n]+/g, " ").trim();

/** Every `tag` element in `html` (the same tag never nests on this page). */
const elements = (html: string, tag: string): Element[] =>
  Array.from(html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "gi")), (m) => ({
    attrs: m[1],
    inner: m[2],
  }));

/** An attribute's value. Anchored on whitespace (574 uses a word boundary), so `id` cannot hit `data-id`. */
const attr = (attrs: string, name: string): string | null =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;

/** A boolean attribute by presence; React SSR emits `required=""`. */
const hasFlag = (attrs: string, name: string): boolean => new RegExp(`(?:^|\\s)${name}(?=[\\s=/]|$)`).test(attrs);

/** `fn` on each variant; a variant without a 200 and exactly one <main> fails without calling it. */
function eachVariant(served: Served[], fn: (s: Served, main: string) => Outcome): Outcome {
  const seen = served.map((s): Outcome =>
    s.main === null ? [false, `${s.variant}: ${statusOf(s.page)}, not exactly one <main>`] : fn(s, s.main),
  );
  return [seen.every(([ok]) => ok), seen.map(([, d]) => d).join("; ")];
}

/** Index of the first difference between two lists, or -1. */
function firstDiff(got: unknown[], want: unknown[]): number {
  for (let i = 0; i < Math.max(got.length, want.length); i += 1) if (!same(got[i], want[i])) return i;
  return -1;
}

/** Both variants of the page, fetched once; GETs never touch the enquiry limiter. */
async function fetchVariants(): Promise<Served[]> {
  const fetched: Array<[Variant, Page | null]> = [
    ["cosmic", await get(PAGE_PATH, null)],
    ["legacy", await get(PAGE_PATH, `${UI_COOKIE}=legacy`)],
  ];
  return fetched.map(([variant, page]) => {
    const doc = ok200(page) ? page.html.replace(SCRIPT, "") : "";
    const mains = elements(doc, "main");
    return { variant, page, doc, main: mains.length === 1 ? mains[0].inner : null };
  });
}

const legE = (served: Served[]): Outcome =>
  eachVariant(served, ({ variant, doc }, main) => {
    const ui = HTML_UI.exec(doc)?.[1] ?? null;
    const all = elements(doc, "h1").map((h) => textOf(h.inner));
    const inMain = elements(main, "h1").map((h) => textOf(h.inner));
    const h2s = elements(main, "h2").map((h) => textOf(h.inner));
    const ok = ui === variant && all.length === 1 && same(inMain, [H1]) && same(h2s, H2S);
    return [ok, `${variant}: 200, data-ui=${JSON.stringify(ui)}, <main> ×1, <h1> ${JSON.stringify(all)}, <h2> ${ok ? `×${h2s.length} match` : JSON.stringify(h2s)}`];
  });

const legF = (served: Served[]): Outcome =>
  eachVariant(served, ({ variant }, main) => {
    const got = elements(main, "p").map((p) => textOf(p.inner));
    const at = firstDiff(got, PARAGRAPHS);
    return at < 0
      ? [true, `${variant}: ${got.length} paragraphs match`]
      : [false, `${variant}: <p> #${at} is ${JSON.stringify(got[at] ?? null)}, want ${JSON.stringify(PARAGRAPHS[at] ?? null)}`];
  });

/** One table as its caption and its TAG/scope:text rows. */
function tableOf(table: Element): { caption: string[]; rows: string[][] } {
  const rows = elements(table.inner, "tr").map((tr) =>
    Array.from(tr.inner.matchAll(CELL), (m) => `${m[1].toUpperCase()}/${attr(m[2], "scope") ?? ""}:${textOf(m[3])}`),
  );
  return { caption: elements(table.inner, "caption").map((c) => textOf(c.inner)), rows };
}

const legG = (served: Served[]): Outcome =>
  eachVariant(served, ({ variant }, main) => {
    const tables = elements(main, "table").map(tableOf);
    if (tables.length !== TABLES.length) return [false, `${variant}: ${tables.length} <table> inside <main>, want ${TABLES.length}`];
    const bad = TABLES.map((want, i) => {
      const { caption, rows } = tables[i];
      const at = firstDiff(rows, want.rows);
      return at < 0 && same(caption, [want.caption]) ? null : `table #${i} caption ${JSON.stringify(caption)}, row #${at} ${JSON.stringify(rows[at] ?? null)}`;
    }).filter((d): d is string => d !== null);
    return [bad.length === 0, `${variant}: ${bad.length ? bad.join("; ") : `${tables.length} tables match`}`];
  });

const legH = (served: Served[]): Outcome =>
  eachVariant(served, ({ variant, doc }) => {
    const titles = elements(doc.replace(SVG, ""), "title").map((t) => textOf(t.inner));
    const descriptions = (doc.match(/<meta\b[^>]*\bname="description"[^>]*>/gi) ?? []).map((m) => decode(attr(m, "content") ?? ""));
    const canonicals = (doc.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) ?? []).map((m) => attr(m, "href"));
    const ok = same(titles, [TITLE]) && same(descriptions, [DESCRIPTION]) && same(canonicals, [CANONICAL]);
    return [ok, `${variant}: <title> ${JSON.stringify(titles)}, description ×${descriptions.length}${ok ? " matches" : ` ${JSON.stringify(descriptions)}`}, canonical ${JSON.stringify(canonicals)}`];
  });

/** RA-579i on one form: label texts, for→required control, the one submit button. */
function formFindings(form: string): string[] {
  const found: string[] = [];
  const labels = elements(form, "label");
  const texts = labels.map((l) => textOf(l.inner));
  if (!same(texts, LABELS)) found.push(`labels ${JSON.stringify(texts)}`);
  const controls = [...Array.from(form.matchAll(INPUT), (m) => m[1]), ...elements(form, "textarea").map((t) => t.attrs)];
  for (const l of labels) {
    const id = attr(l.attrs, "for");
    const control = controls.find((c) => id !== null && attr(c, "id") === id);
    if (!control || !hasFlag(control, "required")) found.push(`for=${JSON.stringify(id)} names no required <input>/<textarea>`);
  }
  const buttons = Array.from(form.matchAll(BUTTON), (m) => ({ type: attr(m[1], "type"), text: textOf(m[2]) }));
  if (!same(buttons, [{ type: "submit", text: SUBMIT }])) found.push(`buttons ${JSON.stringify(buttons)}`);
  return found;
}

const legI = (served: Served[]): Outcome =>
  eachVariant(served, ({ variant }, main) => {
    const forms = elements(main, "form");
    const found = forms.length === 1 ? formFindings(forms[0].inner) : [`${forms.length} <form> inside <main>`];
    const text = textOf(main.replace(TAG, " "));
    found.push(...BANNED.filter(([, re]) => re.test(text)).map(([name]) => `found ${name}`));
    return [found.length === 0, `${variant}: ${found.length ? found.join("; ") : `one form, ${LABELS.length} labelled required controls, one submit; none of ${BANNED.length} banned strings`}`];
  });

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-579 commercial-licence enquiry probe → ${BASE_URL}${PATH} (nonce ${nonce}, ${isLocalBaseUrl(BASE_URL) ? `cf-connecting-ip ${ip}` : "cf-connecting-ip omitted (non-local BASE_URL)"})`);
  await leg("RA-579a", legA);
  await leg("RA-579b", legB);
  await leg("RA-579c", legC);
  await leg("RA-579d", legD);

  const served = await fetchVariants();
  await leg("RA-579e", async () => legE(served));
  await leg("RA-579f", async () => legF(served));
  await leg("RA-579g", async () => legG(served));
  await leg("RA-579h", async () => legH(served));
  await leg("RA-579i", async () => legI(served));

  const run = passed + failures.length;
  const tail = failures.length ? `; failed: ${failures.join(", ")}` : "";
  console.log(`RA-579: ${passed}/${run} passed (skipped: ${skips.join("; ") || "none"}${tail})`);
  if (mode === "absent") console.log(ABSENT_NOTICE);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-579 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
