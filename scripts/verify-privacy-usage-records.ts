/**
 * EBATT-886 §8.A Runtime Acceptance — /privacy names the usage records and dates the policy
 * 12 December 2026 (re-pinned by EBATT-910, EBATT-968 and EBATT-969); /terms keeps 3 December 2026.
 *
 * WHY. The page-level unit suites render the component in jsdom. Only a preview GET proves the
 * shipped Workers build serves the new paragraph, the new retention row and the new date as
 * contiguous text (not `Last updated <!-- -->12 December 2026`).
 *
 * Legs (browser-free, anonymous; no seed, no D1/R2/KV write, no session; never self-skips):
 *   RA-886a  GET /privacy → 200 text/html; body contains the paragraph's closing sentence
 *            "They hold none of your inputs or results."
 *   RA-886b  the same body contains the retention row's "on deletion we remove the link to you
 *            and keep the count".
 *   RA-886c  the same body contains "Last updated 12 December 2026" and not "Last updated
 *            11 December 2026", "Last updated 6 December 2026", "Last updated 5 December 2026" or
 *            "Last updated 3 December 2026".
 *   RA-886d  GET /terms → 200 text/html; body contains "Last updated 3 December 2026".
 *   RA-886e  the same /privacy body contains "Testimonials." and the paragraph's closing sentence
 *            "Deleting your account deletes the rest." (EBATT-968).
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- privacy-usage-records
 */
import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PRIVACY_DATE = "Last updated 12 December 2026";
const SUPERSEDED_PRIVACY_DATE = "Last updated 11 December 2026";
const PRIOR_SUPERSEDED_PRIVACY_DATE = "Last updated 6 December 2026";
const EARLIER_PRIVACY_DATE = "Last updated 5 December 2026";
const TERMS_DATE = "Last updated 3 December 2026";
const USAGE_SENTENCE = "They hold none of your inputs or results.";
const RETENTION_CLAIM = "on deletion we remove the link to you and keep the count";
const TESTIMONIALS_SENTENCE = "Testimonials.";
const TESTIMONIALS_CLOSING = "Deleting your account deletes the rest.";

const probe = createProbe("EBATT-886");

async function getHtml(path: string): Promise<string> {
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { retries: 1, label: `EBATT-886 GET ${path}` });
  const type = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || !type.includes("text/html")) {
    throw new Error(`GET ${path} → ${res.status} ${type}, expected 200 text/html`);
  }
  return res.text;
}

async function main(): Promise<void> {
  let privacy = "";
  await probe.leg("886a", async () => {
    privacy = await getHtml("/privacy");
    return privacy.includes(USAGE_SENTENCE) ? null : `/privacy lacks ${JSON.stringify(USAGE_SENTENCE)}`;
  });
  await probe.leg("886b", async () =>
    privacy.includes(RETENTION_CLAIM) ? null : `/privacy lacks ${JSON.stringify(RETENTION_CLAIM)}`,
  );
  await probe.leg("886c", async () => {
    if (!privacy.includes(PRIVACY_DATE)) return `/privacy lacks ${JSON.stringify(PRIVACY_DATE)}`;
    const stale = [SUPERSEDED_PRIVACY_DATE, PRIOR_SUPERSEDED_PRIVACY_DATE, EARLIER_PRIVACY_DATE, TERMS_DATE].find(
      (date) => privacy.includes(date),
    );
    return stale ? `/privacy still carries ${JSON.stringify(stale)}` : null;
  });
  await probe.leg("886d", async () => {
    const terms = await getHtml("/terms");
    return terms.includes(TERMS_DATE) ? null : `/terms lacks ${JSON.stringify(TERMS_DATE)}`;
  });
  await probe.leg("886e", async () => {
    if (!privacy.includes(TESTIMONIALS_SENTENCE)) return `/privacy lacks ${JSON.stringify(TESTIMONIALS_SENTENCE)}`;
    return privacy.includes(TESTIMONIALS_CLOSING) ? null : `/privacy lacks ${JSON.stringify(TESTIMONIALS_CLOSING)}`;
  });
  probe.finish();
}

void main();
