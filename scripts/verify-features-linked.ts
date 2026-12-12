/**
 * EBATT-933 (features-page-2026-12, F03) §8.A Runtime Acceptance — a real Workers preview.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- features-linked
 *
 *   RA-4950-footer  — GET / is 200 text/html; the footer's "The project" column carries
 *                     href="/features" labelled Features; GET /features answers 200 text/html.
 *   RA-4950-sitemap — GET /sitemap.xml is 200 with an XML content type; the /features <loc>
 *                     appears exactly once; the /features/issues <loc> is absent.
 *   RA-4950-trust   — GET /trust carries COPY §7's corrected sentences, the
 *                     /features#not-built link and not the stale generic-table sentence;
 *                     GET /features carries the id="not-built" anchor the fragment targets.
 *
 * Browser-free, GET-only, writes nothing, seeds nothing, never self-skips.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const probe = createProbe("EBATT-933");

const FOOTER_MARKER = 'id="footer-the-project"';
const FEATURES_HREF = 'href="/features"';
const FEATURES_LABEL = ">Features</a>";
const SITEMAP_LOC = "<loc>https://ebatt.ai/features</loc>";
const SITEMAP_ISSUES_LOC = "<loc>https://ebatt.ai/features/issues</loc>";
/** COPY §7's corrected text. Apostrophes are split out: React escapes them in served text. */
const TRUST_REQUIRED = [
  "one manufacturer",
  "measured OPzS data",
  "The battery catalogue covers few ranges today",
  "Lithium is not sized by a rating factor at all",
  'href="/features#not-built"',
  "What is built, switched off and not built is listed under",
] as const;
const TRUST_REMOVED = [
  "For vented lead-acid, nickel-cadmium and lithium it comes from a generic table",
  "The battery catalogue covers one manufacturer",
] as const;

function isHtml(contentType: string | null): boolean {
  return (contentType ?? "").includes("text/html");
}

async function footerLeg(): Promise<LegVerdict> {
  const home = await probeFetch(`${BASE_URL}/`, {}, {
    timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4950-footer GET /",
  });
  if (home.status !== 200) return `GET / status=${home.status} (expected 200)`;
  if (!isHtml(home.headers.get("content-type"))) return "GET / is not text/html";

  const start = home.text.indexOf(FOOTER_MARKER);
  if (start < 0) return `GET / has no ${FOOTER_MARKER} — the footer's "The project" column is absent`;
  const end = home.text.indexOf("</footer>", start);
  const footer = end < 0 ? home.text.slice(start) : home.text.slice(start, end);
  if (!footer.includes(FEATURES_HREF)) return `the footer's "The project" column has no ${FEATURES_HREF}`;
  if (!footer.includes(FEATURES_LABEL)) return 'the footer link to /features is not labelled "Features"';

  const target = await probeFetch(`${BASE_URL}/features`, {}, {
    timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4950-footer GET /features",
  });
  if (target.status !== 200) return `GET /features (the linked target) status=${target.status} (expected 200)`;
  if (!isHtml(target.headers.get("content-type"))) return "GET /features is not text/html";
  return null;
}

async function sitemapLeg(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}/sitemap.xml`, {}, {
    timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4950-sitemap GET /sitemap.xml",
  });
  if (res.status !== 200) return `GET /sitemap.xml status=${res.status} (expected 200)`;
  if (!(res.headers.get("content-type") ?? "").includes("xml")) {
    return `GET /sitemap.xml content-type=${res.headers.get("content-type")} (expected an XML type)`;
  }
  const count = res.text.split(SITEMAP_LOC).length - 1;
  if (count !== 1) return `${SITEMAP_LOC} appears ${count} time(s) (expected exactly 1)`;
  if (res.text.includes(SITEMAP_ISSUES_LOC)) return `${SITEMAP_ISSUES_LOC} must not be listed`;
  return null;
}

async function trustLeg(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}/trust`, {}, {
    timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4950-trust GET /trust",
  });
  if (res.status !== 200) return `GET /trust status=${res.status} (expected 200)`;
  if (!isHtml(res.headers.get("content-type"))) return "GET /trust is not text/html";

  const missing = TRUST_REQUIRED.filter((needle) => !res.text.includes(needle));
  if (missing.length > 0) return `GET /trust is missing: ${missing.join(" | ")}`;
  const stale = TRUST_REMOVED.filter((needle) => res.text.includes(needle));
  if (stale.length > 0) return `GET /trust still serves: ${stale.join(" | ")}`;

  const target = await probeFetch(`${BASE_URL}/features`, {}, {
    timeoutMs: TIMEOUT_MS, retries: 0, label: "RA-4950-trust GET /features#not-built target",
  });
  if (target.status !== 200) return `GET /features (the #not-built target) status=${target.status} (expected 200)`;
  if (!target.text.includes('id="not-built"')) return 'GET /features has no id="not-built" anchor';
  return null;
}

async function main(): Promise<void> {
  await probe.leg("4950-footer", footerLeg);
  await probe.leg("4950-sitemap", sitemapLeg);
  await probe.leg("4950-trust", trustLeg);
  probe.finish();
}

void main().catch((err) => {
  probe.fail("4950x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
