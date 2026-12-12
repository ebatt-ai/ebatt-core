/**
 * EBATT-BUGFIX-240 §8.A Runtime Acceptance — the PDF lead-capture form asks only for consent to
 * receive the report: no "occasional updates about battery engineering" wording, and (EBATT-865) a
 * /privacy link ships in every chunk that carries the consent label. Also asserts that /privacy and
 * /terms are served and that the footer links to both, and that /api/leads/capture still loads in
 * the Worker.
 *
 * WHY the served chunks. LeadCaptureForm is mounted with `showLeadCapture = false` at all three
 * calculator sites, so no visitor can open the modal today; the component still ships in the
 * calculators' lazy chunks. The probe walks every chunk reachable from the calculator page
 * (scripts/lib/served-chunks.ts) and asserts on the text the Worker serves.
 *
 * NOT PROVEN HERE: that a captured lead carries no marketing opt-in (ERPNext consent_marketing 0,
 * Frappe CRM note "Marketing consent: no", webhook consent_marketing false, Listmonk transactional
 * list only). A valid POST would create a real CRM lead, Listmonk subscriber and n8n event, which CI
 * must never do (the EBATT-595 reasoning). That is proven by src/__tests__/leads-capture-route.test.ts,
 * src/__tests__/lead-pipeline.test.ts and src/__tests__/lead-pipeline-capture-frappe-crm.test.ts.
 *
 * Legs (browser-free, anonymous; no write, no session):
 *   RA-240a  GET /tools/ieee-485-battery-sizing → 200 text/html; the chunk walk is not capped and
 *            ≥ 1 walked chunk contains NEW_LABEL (positive control: the walk reached the form).
 *            Fallback F1: if the IEEE 485 walk finds no hit, walk /tools/hydrogen-venting-calculator.
 *   RA-240b  no walked chunk contains OLD_WORDING.
 *   RA-240c  every chunk containing NEW_LABEL also contains "/privacy" (EBATT-865: the link now
 *            ships beside the consent label; the old 400-character window is gone because a
 *            compiled chunk places the label constant away from the JSX href).
 *   RA-240d  POST /api/leads/capture with a schema-invalid body → 400, success:false, no `pipeline`
 *            key: the edited route loads in the Worker and creates nothing.
 *   RA-240e  GET /privacy → 200 text/html, body contains the legal strings below.
 *   RA-240f  GET /terms → 200 text/html, body contains the legal strings below.
 *   RA-240g  GET / → 200 text/html, initial HTML contains href="/privacy" and href="/terms".
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-240-report-consent
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, reachableChunks, type ReachableChunks } from "./lib/served-chunks";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PAGES = ["/tools/ieee-485-battery-sizing", "/tools/hydrogen-venting-calculator"] as const;
const NEW_LABEL = "I consent to eBatt.ai storing my contact information to receive this report.";
const OLD_WORDING = "occasional updates about battery engineering";
const PRIVACY_HREF = "/privacy";
const LEGAL_MUST_CONTAIN = ["eBatt Limited", "9471791"] as const;
/** EBATT-886: /privacy and /terms now carry different "Last updated" dates. */
const LEGAL_LAST_UPDATED_BY_PATH: Record<string, string> = {
  "/privacy": "Last updated 12 December 2026",
  "/terms": "Last updated 3 December 2026",
};
const INVALID_LEAD = { email: "not-an-email", fullName: "", calculatorType: "ieee-485" };

const probe = createProbe("EBATT-BUGFIX-240");

interface Walk {
  page: string;
  chunks: ReachableChunks;
  labelHits: string[];
}

/** Fetches `page` and walks its reachable chunks; throws when the page is not 200 text/html. */
async function walkPage(page: string): Promise<Walk> {
  const res = await probeFetch(`${BASE_URL}${page}`, {}, { retries: 1, label: `ebatt-bugfix-240 GET ${page}` });
  const type = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || !type.includes("text/html")) {
    throw new Error(`GET ${page} → ${res.status} ${type}, expected 200 text/html`);
  }
  const chunks = await reachableChunks(BASE_URL, res.text, { label: "ebatt-bugfix-240" });
  return { page, chunks, labelHits: chunksContaining(chunks.bodies, NEW_LABEL) };
}

/** Walks the first page; falls back to the next (F1) only when the first finds no NEW_LABEL. */
async function findLabelWalk(): Promise<Walk> {
  let walk = await walkPage(PAGES[0]);
  for (const page of PAGES.slice(1)) {
    if (walk.labelHits.length > 0) break;
    console.log(`NOTE  no chunk reachable from ${walk.page} contains the label; walking ${page} (F1)`);
    walk = await walkPage(page);
  }
  return walk;
}

function legA(walk: Walk): LegVerdict {
  const { chunks, labelHits } = walk;
  if (chunks.capped) return `chunk walk from ${walk.page} hit the cap at ${chunks.bodies.size} chunks`;
  if (labelHits.length === 0) return `0 of ${chunks.bodies.size} chunks reachable from ${walk.page} contain the label`;
  return null;
}

function legB(walk: Walk): LegVerdict {
  const hits = chunksContaining(walk.chunks.bodies, OLD_WORDING);
  return hits.length === 0 ? null : `old marketing wording in ${hits.join(", ")}`;
}

function legC(walk: Walk): LegVerdict {
  if (walk.labelHits.length === 0) return "no chunk contains the label, so the link cannot be checked";
  const offenders = walk.labelHits.filter((path) => {
    const body = walk.chunks.bodies.get(path) ?? "";
    return !body.includes(PRIVACY_HREF);
  });
  return offenders.length === 0
    ? null
    : `no "${PRIVACY_HREF}" in the same served chunk as the consent label: ${offenders.join(", ")}`;
}

async function legD(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}/api/leads/capture`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(INVALID_LEAD),
  }, { retries: 0, label: "ebatt-bugfix-240 POST /api/leads/capture" });
  let body: Record<string, unknown> | null = null;
  try {
    body = JSON.parse(res.text) as Record<string, unknown>;
  } catch {
    return `status ${res.status}, body is not JSON: ${res.text.slice(0, 120)}`;
  }
  if (res.status !== 400) return `status ${res.status}, expected 400`;
  if (body.success !== false) return `success is ${JSON.stringify(body.success)}, expected false`;
  if ("pipeline" in body) return "a 400 response carried a pipeline key";
  return null;
}

async function legLegalPage(path: string): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}${path}`, {}, { retries: 1, label: `ebatt-bugfix-240 GET ${path}` });
  const type = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || !type.includes("text/html")) return `GET ${path} → ${res.status} ${type}, expected 200 text/html`;
  const required: string[] = [...LEGAL_MUST_CONTAIN];
  const pageDate = LEGAL_LAST_UPDATED_BY_PATH[path];
  if (pageDate) required.push(pageDate);
  const missing = required.filter((s) => !res.text.includes(s));
  return missing.length === 0 ? null : `GET ${path} is missing ${missing.join(", ")}`;
}

async function legHomeFooter(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}/`, {}, { retries: 1, label: "ebatt-bugfix-240 GET /" });
  const type = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || !type.includes("text/html")) return `GET / → ${res.status} ${type}, expected 200 text/html`;
  const missing = ['href="/privacy"', 'href="/terms"'].filter((s) => !res.text.includes(s));
  return missing.length === 0 ? null : `GET / footer is missing ${missing.join(", ")}`;
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-240 §8.A report-consent probe against ${BASE_URL}`);
  let walk: Walk | null = null;
  await probe.leg("240a", async () => {
    walk = await findLabelWalk();
    return legA(walk);
  });
  const walked = walk as Walk | null;
  if (walked) {
    await probe.leg("240b", async () => legB(walked));
    await probe.leg("240c", async () => legC(walked));
  } else {
    probe.fail("240b", "no chunk walk (RA-240a failed before walking)");
    probe.fail("240c", "no chunk walk (RA-240a failed before walking)");
  }
  await probe.leg("240d", legD);
  await probe.leg("240e", () => legLegalPage("/privacy"));
  await probe.leg("240f", () => legLegalPage("/terms"));
  await probe.leg("240g", legHomeFooter);
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-240 — probe aborted: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
