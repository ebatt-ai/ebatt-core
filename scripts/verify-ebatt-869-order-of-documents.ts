/**
 * EBATT-869 §8.A Runtime Acceptance — the typical order-of-documents page is served on a REAL
 * Workers preview, and the page, the sitemap and the exported constant agree.
 *
 * WHY. The unit and page tests render in jsdom and import the module directly. Only a preview
 * shows that the route is in the Worker build, that the copy reaches the served HTML as
 * server-rendered text, that the sitemap lists it, and that the served order is the order of the
 * constant P04 imports.
 *
 * Legs (browser-free; two anonymous GETs and one module import; creates nothing; needs no session,
 * no cookie, no seed, no D1/R2/KV access; never self-skips):
 *   RA-869a  GET the page, no cookie → 200, content-type text/html, the exact title.
 *   RA-869b  the served body carries all ten rank labels, in order (each first index strictly
 *            greater than the previous one).
 *   RA-869c  the served body carries the mandatory-law note, the conflict rule, the deviation
 *            rule, the warranty rule, the last-rank rule and the not-legal-advice sentence.
 *   RA-869d  the module (the source P04 imports) has ten ranks ranked 1..10, its labels and
 *            orderOfDocumentsLines() equal the pinned labels, and that order is the served order.
 *   RA-869e  GET /sitemap.xml, no cookie → 200 and the page's <loc> appears exactly once.
 *
 * Every <script> block is removed before matching, because the App Router RSC flight payload
 * repeats the copy. React escapes the apostrophes in "vendor's", so entities are decoded before
 * comparing. Every failure returns a reason (status + a short body slice, never a full dump).
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-869-order-of-documents
 */
import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  TYPICAL_ORDER_OF_DOCUMENTS,
  orderOfDocumentsLines,
} from "../src/lib/legal/order-of-documents";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PATH = "/guides/typical-order-of-documents";
const SITEMAP_PATH = "/sitemap.xml";
const HTTP_OK = 200;

// The §3 literals, pinned here on purpose: importing them would not catch a drift in the constant.
const TITLE = "Typical order of documents for an equipment purchase";
const MANDATORY_LAW_NOTE =
  "Laws and codes that are mandatory where the equipment is made, shipped or installed always apply. Nothing in this order overrides them.";
const CONFLICT_RULE =
  "Otherwise, if two documents disagree, the one higher in this list applies.";
const LABELS = [
  "Purchase order changes signed after award (the latest first)",
  "Agreed clarifications and deviations, including the vendor's better guarantees",
  "Purchase order and its schedules: scope, tag list, quantities, price, payment and delivery only",
  "Special conditions of purchase",
  "General terms and conditions",
  "Equipment datasheets and drawings, even when attached to a requisition",
  "Project specifications, even when attached to a requisition",
  "Company standards and codes the Buyer chose",
  "The vendor's technical proposal: accepted technical pages only",
  "The vendor's standard product specifications, only to fill gaps",
];
const DEVIATION_RULE =
  "A deviation or schedule changes the terms on liability, indemnity, warranty or intellectual property only if it names the clause it changes.";
const WARRANTY_RULE =
  "A longer warranty in the deviations must name the warranty clause it changes.";
const LAST_RANK_RULE =
  "A vendor's promise that is in neither the deviations nor the purchase order ranks with the vendor's own documents, at the bottom of this list.";
const NOT_LEGAL_ADVICE =
  "This is general guidance, not legal advice. Companies rank documents differently. The signed contract decides.";
const SITEMAP_LOC = "<loc>https://ebatt.ai/guides/typical-order-of-documents</loc>";

const SCRIPT = /<script\b[\s\S]*?<\/script>/gi;
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Entities decoded in one left-to-right pass, so "&amp;#39;" stays "&#39;". */
function decode(s: string): string {
  return s.replace(ENTITY, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? whole;
    const hex = e[1] === "x" || e[1] === "X";
    return String.fromCodePoint(hex ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
}

/** The served document with the RSC flight payload removed and entities decoded. */
const readable = (html: string): string => decode(html.replace(SCRIPT, ""));

/** A short, one-line slice for a failure detail. */
const slice = (s: string): string => JSON.stringify(s.slice(0, 160));

/** The first pinned sentence missing from `text`, or null. */
function firstMissing(text: string, sentences: readonly string[]): string | null {
  return sentences.find((sentence) => !text.includes(sentence)) ?? null;
}

/** The index of the first label that is missing or not after the previous one, or -1. */
function orderBreak(text: string): number {
  let previous = -1;
  for (let i = 0; i < LABELS.length; i += 1) {
    const at = text.indexOf(LABELS[i]);
    if (at < 0 || at <= previous) return i;
    previous = at;
  }
  return -1;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-869 order-of-documents probe → ${BASE_URL}`);
  const probe = createProbe("EBATT-869 order-of-documents");
  let body = "";

  await probe.leg("869a", async () => {
    const res = await probeFetch(
      `${BASE_URL}${PATH}`,
      { redirect: "manual" },
      { retries: 0, label: "EBATT-869 GET page" },
    );
    body = readable(res.text);
    const contentType = res.headers.get("content-type") ?? "";
    if (res.status !== HTTP_OK) return `status ${res.status}; body ${slice(body)}`;
    if (!contentType.includes("text/html")) return `content-type ${JSON.stringify(contentType)}`;
    if (!body.includes(TITLE)) return `title missing; body ${slice(body)}`;
    return null;
  });

  await probe.leg("869b", async () => {
    const at = orderBreak(body);
    if (at < 0) return null;
    const index = body.indexOf(LABELS[at]);
    return `rank ${at + 1} ${index < 0 ? "missing" : `out of order at ${index}`}: ${JSON.stringify(LABELS[at])}`;
  });

  await probe.leg("869c", async () => {
    const missing = firstMissing(body, [
      MANDATORY_LAW_NOTE,
      CONFLICT_RULE,
      DEVIATION_RULE,
      WARRANTY_RULE,
      LAST_RANK_RULE,
      NOT_LEGAL_ADVICE,
      "Companies rank documents differently",
      "The signed contract decides",
    ]);
    if (missing) return `missing ${JSON.stringify(missing)}; body ${slice(body)}`;
    return null;
  });

  await probe.leg("869d", async () => {
    const ranks = TYPICAL_ORDER_OF_DOCUMENTS.ranks;
    if (ranks.length !== LABELS.length) return `${ranks.length} ranks, want ${LABELS.length}`;
    const numbered = ranks.map((entry) => entry.rank).join(",");
    if (numbered !== "1,2,3,4,5,6,7,8,9,10") return `ranks numbered ${numbered}`;
    const constantLabels = ranks.map((entry) => entry.label);
    if (JSON.stringify(constantLabels) !== JSON.stringify(LABELS)) {
      return `constant labels differ: ${JSON.stringify(constantLabels)}`;
    }
    const helperLabels = orderOfDocumentsLines().map((entry) => entry.label);
    if (JSON.stringify(helperLabels) !== JSON.stringify(LABELS)) {
      return `orderOfDocumentsLines() differs: ${JSON.stringify(helperLabels)}`;
    }
    const at = orderBreak(body);
    if (at >= 0) return `served order breaks at rank ${at + 1}: ${JSON.stringify(LABELS[at])}`;
    return null;
  });

  await probe.leg("869e", async () => {
    const res = await probeFetch(
      `${BASE_URL}${SITEMAP_PATH}`,
      { redirect: "manual" },
      { retries: 0, label: "EBATT-869 GET sitemap" },
    );
    if (res.status !== HTTP_OK) return `status ${res.status}; body ${slice(res.text)}`;
    const hits = res.text.split(SITEMAP_LOC).length - 1;
    if (hits !== 1) return `${hits} occurrences of the page's <loc>; body ${slice(res.text)}`;
    return null;
  });

  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-869 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
