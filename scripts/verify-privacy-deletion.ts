/**
 * EBATT-910 §8.A Runtime Acceptance — /privacy says deleting an account deletes the files the
 * person bought and keeps only the purchase record, and the superseded sentence is gone.
 *
 * WHY. The page-level unit test renders the component in jsdom. Only a preview GET proves the
 * shipped Workers build serves the new sentence as contiguous text (JSX line breaks collapse to
 * one space) and serves no rendering of the old one.
 *
 * Legs (browser-free, anonymous; no seed, no D1/R2/KV write, no session; never self-skips):
 *   RA-910a  GET /privacy → 200 text/html.
 *   RA-910b  the body contains the new sentence, contiguous.
 *   RA-910c  the body does not contain the superseded sentence.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- privacy-deletion
 */
import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const DELETION_SENTENCE =
  "If you ask us to delete your account, we delete everything in it, including the files you bought, and keep only the record of each purchase, because New Zealand tax law requires it.";
const SUPERSEDED_DELETION_SENTENCE =
  "If you ask us to delete your account, we delete everything in it except purchase records we must keep for tax.";

const probe = createProbe("EBATT-910");

async function getHtml(path: string): Promise<string> {
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { retries: 1, label: `EBATT-910 GET ${path}` });
  const type = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || !type.includes("text/html")) {
    throw new Error(`GET ${path} → ${res.status} ${type}, expected 200 text/html`);
  }
  return res.text;
}

async function main(): Promise<void> {
  let privacy = "";
  await probe.leg("910a", async () => {
    privacy = await getHtml("/privacy");
    return null;
  });
  await probe.leg("910b", async () =>
    privacy.includes(DELETION_SENTENCE) ? null : `/privacy lacks ${JSON.stringify(DELETION_SENTENCE)}`,
  );
  await probe.leg("910c", async () =>
    privacy.includes(SUPERSEDED_DELETION_SENTENCE)
      ? `/privacy still carries ${JSON.stringify(SUPERSEDED_DELETION_SENTENCE)}`
      : null,
  );
  probe.finish();
}

void main();
