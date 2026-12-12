/**
 * EBATT-802 §8.A Runtime Acceptance — the dated basis page is served at /trust/first-claim, each home
 * page carries exactly one marker inside its <h1>, and the page is absent from the sitemap, on a REAL
 * Workers preview.
 *
 * Legs (each prints `PASS  RA-4000x` / `FAIL  RA-4000x`; exit 1 on any FAIL or when no leg ran):
 *   RA-4000a  GET /trust/first-claim → 200; the body carries the dated intro, the first table product
 *             and the "Where the search stops" heading, plus "Checked again, 4 December 2026" and
 *             "hydrogen-evolution"; the first <h1>'s text is exactly the report title.
 *   RA-4000b  every <meta name="robots"|"googlebot"> carries no comma-separated token equal to "index",
 *             and at least one carries both "noindex" and "follow". The falsifier for the root layout's
 *             robots.index: true: if page metadata merges instead of replacing, this leg fails.
 *   RA-4000c  GET / (no cookie) → 200; the first <h1> has font-display; after every <script> block is
 *             removed, exactly one anchor points at /trust/first-claim and it sits inside that <h1>.
 *   RA-4000d  GET / with Cookie: ui=legacy → 200; the first <h1> holds class="text-gradient"; exactly
 *             one anchor points at /trust/first-claim and it sits inside that <h1>.
 *   RA-4000e  GET /sitemap.xml → 200; has <urlset>, has no "first-claim", and has exactly one
 *             <loc>https://ebatt.ai/trust</loc> (the control, so an empty or truncated file cannot pass).
 *   RA-4000f  GET / and GET / with Cookie: ui=legacy → 200; each first <h1>, after <script> removal and
 *             <br> → space, carries the retained "The world's first AI-powered battery quote engine"
 *             exactly once (the owner's 2 December 2026 ruling keeps the headline).
 *
 * <script> blocks are stripped before every count: the RSC flight payload repeats the href in escaped
 * JSON and would otherwise satisfy a marker count. Four anonymous GETs; creates nothing, seeds nothing,
 * writes no D1 row.
 *
 * Usage (npm run preview -- --port 8788):
 *   BASE_URL=http://localhost:8788 npm run verify -- world-first-evidence
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HTTP_OK = 200;
const MARKER_HREF = "/trust/first-claim";
const BASIS_TITLE = "Basis for the home-page claim of being first";

const probe = createProbe("EBATT-802");

interface Surface {
  status: number;
  body: string;
  error: string | null;
}

async function get(path: string, headers: Record<string, string>, label: string): Promise<Surface> {
  try {
    const res = await probeFetch(`${BASE_URL}${path}`, { headers, redirect: "manual" }, { retries: 0, label });
    return { status: res.status, body: res.text, error: null };
  } catch (err) {
    return { status: 0, body: "", error: errorText(err) };
  }
}

/** Remove every <script> block, including the RSC flight payload, before any count. */
const stripScripts = (html: string): string => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");

/** The inner HTML of the first <h1>, or null when the page has none. */
function firstH1Inner(html: string): string | null {
  const match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  return match ? match[1] : null;
}

/** The attribute string of the first <h1>, or null when the page has none. */
function firstH1Attributes(html: string): string | null {
  const match = /<h1\b([^>]*)>/i.exec(html);
  return match ? match[1] : null;
}

/** One attribute value from an open tag; attribute order is never assumed. */
function attr(tag: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

/** Every <a> open tag whose href attribute equals `href`, in document order. */
function anchorsTo(html: string, href: string): string[] {
  const tags = html.match(/<a\b[^>]*>/gi) ?? [];
  return tags.filter((tag) => attr(tag, "href") === href);
}

/** Every <meta> that carries both a name and a content attribute, lower-cased names. */
function metaTags(html: string): Array<{ name: string; content: string }> {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const out: Array<{ name: string; content: string }> = [];
  for (const tag of tags) {
    const name = attr(tag, "name");
    const content = attr(tag, "content");
    if (name !== null && content !== null) out.push({ name: name.toLowerCase(), content });
  }
  return out;
}

/** Comma-separated directive tokens, trimmed and lower-cased. */
const tokens = (content: string): string[] =>
  content.split(",").map((token) => token.trim().toLowerCase()).filter(Boolean);

/** Text of an HTML fragment: tags stripped, the common entities decoded, whitespace collapsed. */
function textOf(fragment: string): string {
  return fragment
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** The observed scalars, never a whole body. */
const describeMetas = (metas: Array<{ name: string; content: string }>): string =>
  metas.map((meta) => `${meta.name}=${JSON.stringify(meta.content)}`).join(", ");

async function main(): Promise<void> {
  const [basis, cosmic, legacy, sitemapXml] = await Promise.all([
    get(MARKER_HREF, {}, "GET /trust/first-claim"),
    get("/", {}, "GET /"),
    get("/", { cookie: "ui=legacy" }, "GET / (ui=legacy)"),
    get("/sitemap.xml", {}, "GET /sitemap.xml"),
  ]);

  await probe.leg("4000a", async (): Promise<LegVerdict> => {
    if (basis.error !== null) return `GET ${MARKER_HREF} failed: ${basis.error}`;
    if (basis.status !== HTTP_OK) return `GET ${MARKER_HREF} returned ${basis.status}`;
    const missing = [
      "Search completed 24 November 2026",
      "Alibaba Accio Agent",
      "Where the search stops",
      "Checked again, 4 December 2026",
      "hydrogen-evolution",
    ].filter((needle) => !basis.body.includes(needle));
    if (missing.length > 0) return `body is missing ${missing.map((needle) => JSON.stringify(needle)).join(", ")}`;
    const inner = firstH1Inner(basis.body);
    const text = inner === null ? null : textOf(inner);
    if (text !== BASIS_TITLE) return `first <h1> text is ${JSON.stringify(text)}`;
    return null;
  });

  await probe.leg("4000b", async (): Promise<LegVerdict> => {
    if (basis.error !== null) return `GET ${MARKER_HREF} failed: ${basis.error}`;
    if (basis.status !== HTTP_OK) return `GET ${MARKER_HREF} returned ${basis.status}`;
    const metas = metaTags(basis.body).filter((meta) => meta.name === "robots" || meta.name === "googlebot");
    if (metas.length === 0) return "the page head carries no robots or googlebot meta";
    const granting = metas.filter((meta) => tokens(meta.content).includes("index"));
    if (granting.length > 0) return `${granting.length} meta(s) grant index: ${describeMetas(granting)}`;
    const noindexFollow = metas.some(
      (meta) => tokens(meta.content).includes("noindex") && tokens(meta.content).includes("follow"),
    );
    if (!noindexFollow) return `no meta carries both noindex and follow: ${describeMetas(metas)}`;
    return null;
  });

  await probe.leg("4000c", async (): Promise<LegVerdict> => {
    if (cosmic.error !== null) return `GET / failed: ${cosmic.error}`;
    if (cosmic.status !== HTTP_OK) return `GET / returned ${cosmic.status}`;
    const html = stripScripts(cosmic.body);
    const h1Attrs = firstH1Attributes(html);
    if (h1Attrs === null) return "GET / has no <h1>";
    const className = attr(h1Attrs, "class") ?? "";
    if (!/\bfont-display\b/.test(className)) return `first <h1> class is ${JSON.stringify(className)}`;
    const all = anchorsTo(html, MARKER_HREF).length;
    if (all !== 1) return `body has ${all} anchors to ${MARKER_HREF} after script removal`;
    const inside = anchorsTo(firstH1Inner(html) ?? "", MARKER_HREF).length;
    if (inside !== 1) return `the <h1> has ${inside} anchors to ${MARKER_HREF}`;
    return null;
  });

  await probe.leg("4000d", async (): Promise<LegVerdict> => {
    if (legacy.error !== null) return `GET / (ui=legacy) failed: ${legacy.error}`;
    if (legacy.status !== HTTP_OK) return `GET / (ui=legacy) returned ${legacy.status}`;
    const html = stripScripts(legacy.body);
    const inner = firstH1Inner(html);
    if (inner === null) return "GET / (ui=legacy) has no <h1>";
    if (!inner.includes('class="text-gradient"')) return "the first <h1> does not hold class=\"text-gradient\"";
    const all = anchorsTo(html, MARKER_HREF).length;
    if (all !== 1) return `body has ${all} anchors to ${MARKER_HREF} after script removal`;
    const inside = anchorsTo(inner, MARKER_HREF).length;
    if (inside !== 1) return `the <h1> has ${inside} anchors to ${MARKER_HREF}`;
    return null;
  });

  await probe.leg("4000e", async (): Promise<LegVerdict> => {
    if (sitemapXml.error !== null) return `GET /sitemap.xml failed: ${sitemapXml.error}`;
    if (sitemapXml.status !== HTTP_OK) return `GET /sitemap.xml returned ${sitemapXml.status}`;
    if (!sitemapXml.body.includes("<urlset")) return "the sitemap has no <urlset";
    if (sitemapXml.body.includes("first-claim")) return "the sitemap mentions first-claim";
    const control = (sitemapXml.body.match(/<loc>https:\/\/ebatt\.ai\/trust<\/loc>/g) ?? []).length;
    if (control !== 1) return `the sitemap has ${control} <loc>https://ebatt.ai/trust</loc> entries`;
    return null;
  });

  await probe.leg("4000f", async (): Promise<LegVerdict> => {
    const headline = "The world's first AI-powered battery quote engine";
    for (const [label, surface] of [["/", cosmic], ["/ (ui=legacy)", legacy]] as const) {
      if (surface.error !== null) return `GET ${label} failed: ${surface.error}`;
      if (surface.status !== HTTP_OK) return `GET ${label} returned ${surface.status}`;
      const inner = firstH1Inner(stripScripts(surface.body));
      if (inner === null) return `GET ${label} has no <h1>`;
      const text = textOf(inner.replace(/<br\s*\/?>/gi, " ")).replace(/&apos;/gi, "'").replace(/\s+/g, " ");
      const count = text.split(headline).length - 1;
      if (count !== 1) return `GET ${label} first <h1> carries the retained headline ${count} times`;
    }
    return null;
  });

  probe.finish();
}

void main();
