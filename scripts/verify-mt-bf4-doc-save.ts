/**
 * EBATT-641 §8.A Runtime Acceptance (mt-bf BF-4): the doc-register save and
 * read-back path is intact on a real Worker, including the precondition of the
 * bug this spec fixes — two register rows that share one content-addressed R2
 * object (`objects/<sha256>`).
 *
 * What this proves:
 *   RA-641a  POST /api/v1/doc-register/save (HYBRID) → 201 with docRegisterId and
 *            the probe's own sha256.
 *   RA-641b  GET /api/v1/doc-register/{idA}/download → 200, body hashes to the
 *            probe's sha256; the same GET without a cookie → 401 (so the 200
 *            came from the authenticated owner path).
 *   RA-641c  the same save as INSTALL → 201 with a DIFFERENT docRegisterId and the
 *            same sha256: two rows now reference one objects/<sha256>.
 *   RA-641d  both rows download byte-identically.
 *
 * What this does NOT prove: the no-delete-on-D1-failure fix itself. A Workers
 * preview offers no fault injection, so that assertion is unit-only
 * (src/__tests__/doc-register/save-primitive.test.ts T10–T12). Adding a
 * test-only seam to the save path would itself be a defect surface.
 *
 * Prereqs (spec §8.A): local D1 migrated, the shared fixture seeded by
 * scripts/seed-runtime-acceptance-e2e.ts (leg 0300), and `npm run preview`
 * on port 8788. Local D1 only — the FIXTURE session must never be seeded into
 * production.
 *
 * Writes: 2 saves as the shared fixture user. The save route's own cap is
 * 20 saves / 60 s; a 429 waits Retry-After (≤61 s) and resends once (A4).
 *
 * Usage:
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-mt-bf4-doc-save.ts
 *   npm run verify -- mt-bf4-doc-save
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 */
import { createHash } from "node:crypto";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SAVE_PATH = "/api/v1/doc-register/save";
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
/** Fixed bytes, distinct from every other probe's fixture, so objects/<sha256> is this probe's own key. */
const PDF = Buffer.from("%PDF-1.4\n% EBATT-641 mt-bf4 shared-object fixture\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const SHA256 = createHash("sha256").update(PDF).digest("hex");

const HTTP_CREATED = 201;
const HTTP_TOO_MANY = 429;
/** Upper bound on one 429 wait; the save route's window is 60 s. */
const MAX_RETRY_AFTER_S = 61;
const MS_PER_S = 1000;

type Check = [label: string, ok: boolean, detail?: string];
let failures = 0;

/** One `PASS  RA-641x — …` / `FAIL  RA-641x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] =>
    [["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

interface Saved {
  status: number;
  docRegisterId?: string;
  sha256?: string;
  text: string;
  requestId: string;
}

interface SaveEnvelope {
  result?: { docRegisterId?: string; sha256?: string };
}

function parseJson(text: string): SaveEnvelope | null {
  try {
    return JSON.parse(text) as SaveEnvelope;
  } catch {
    return null;
  }
}

/** A fresh multipart body per attempt — a FormData/Blob is single-use once sent. */
function saveForm(docType: "HYBRID" | "INSTALL"): FormData {
  const form = new FormData();
  form.append("pdfBlob", new Blob([PDF], { type: "application/pdf" }), "mt-bf4.pdf");
  form.append("projectId", FIXTURE.projectId);
  form.append("docType", docType);
  form.append("status", "S0");
  form.append("sha256", SHA256);
  form.append("title", `EBATT-641 probe ${docType}`);
  return form;
}

/**
 * One multipart save as the fixture user. Non-idempotent, so probeFetch's default
 * of 0 retries is required; redirects are reported, never followed. A first 429
 * waits Retry-After (≤61 s) and resends once (Amendment A4); a second 429 is a FAIL.
 */
async function save(docType: "HYBRID" | "INSTALL"): Promise<Saved> {
  for (let attempt = 0; ; attempt += 1) {
    const res = await probeFetch(
      `${BASE_URL}${SAVE_PATH}`,
      { method: "POST", redirect: "manual", headers: { cookie: COOKIE }, body: saveForm(docType) },
      { retries: 0, label: `EBATT-641 save ${docType}` },
    );
    if (res.status === HTTP_TOO_MANY && attempt === 0) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || MAX_RETRY_AFTER_S, MAX_RETRY_AFTER_S);
      console.log(`  [EBATT-641 save ${docType}] 429 from the save velocity cap; waiting ${wait} s, then one more send`);
      await new Promise((r) => setTimeout(r, wait * MS_PER_S));
      continue;
    }
    const body = parseJson(res.text);
    return {
      status: res.status,
      docRegisterId: body?.result?.docRegisterId,
      sha256: body?.result?.sha256,
      text: res.text,
      requestId: res.headers.get("x-request-id") ?? "(none)",
    };
  }
}

/** Read a document back through the register download route; returns the status and the body's digest. */
async function download(docId: string, cookie?: string): Promise<{ status: number; sha256: string }> {
  const url = `${BASE_URL}/api/v1/doc-register/${docId}/download?projectId=${FIXTURE.projectId}`;
  const res = await probeFetch(url, { redirect: "manual", headers: cookie ? { cookie } : {} }, { label: "EBATT-641 download", retries: 1 });
  return { status: res.status, sha256: createHash("sha256").update(res.rawBody).digest("hex") };
}

/** Status + diagnostics for a non-201 save; the route hides the real cause behind a generic 500. */
function saveDetail(s: Saved): string {
  if (s.status === HTTP_CREATED) return `status 201, docRegisterId=${s.docRegisterId}`;
  return `status ${s.status}, x-request-id ${s.requestId}, body ${s.text.slice(0, 300)}`;
}

const ids: { a?: string; b?: string } = {};

/** RA-641a: the save still returns 201 with its own digest. */
async function legA(): Promise<Check[]> {
  const saved = await save("HYBRID");
  const ok =
    saved.status === HTTP_CREATED && Boolean(saved.docRegisterId) && saved.sha256 === SHA256;
  if (ok) ids.a = saved.docRegisterId;
  return [[`POST save HYBRID → 201 with docRegisterId and sha256 ${SHA256}`, ok, saveDetail(saved)]];
}

/** RA-641b: the authenticated download returns the bytes; an anonymous one is 401. */
async function legB(): Promise<Check[]> {
  if (!ids.a) return [["prerequisite", false, "no docRegisterId from RA-641a"]];
  const authed = await download(ids.a, COOKIE);
  const anon = await download(ids.a);
  return [
    [`GET idA download with cookie → 200 and digest ${SHA256}`, authed.status === 200 && authed.sha256 === SHA256,
      `status ${authed.status}, sha256 ${authed.sha256}`],
    ["GET idA download without cookie → 401", anon.status === 401, `status ${anon.status}`],
  ];
}

/** RA-641c: a second row of another docType shares the one content-addressed object. */
async function legC(): Promise<Check[]> {
  if (!ids.a) return [["prerequisite", false, "no docRegisterId from RA-641a"]];
  const saved = await save("INSTALL");
  const ok =
    saved.status === HTTP_CREATED &&
    Boolean(saved.docRegisterId) &&
    saved.docRegisterId !== ids.a &&
    saved.sha256 === SHA256;
  if (ok) ids.b = saved.docRegisterId;
  return [[`POST save INSTALL → 201 with a second docRegisterId and the same sha256`, ok, saveDetail(saved)]];
}

/** RA-641d: the two rows sharing one object both read back byte-identically. */
async function legD(): Promise<Check[]> {
  if (!ids.a || !ids.b) {
    return [["prerequisite", false, `no docRegisterId from ${ids.a ? "RA-641c" : "RA-641a"}`]];
  }
  const a = await download(ids.a, COOKIE);
  const b = await download(ids.b, COOKIE);
  return [
    [`GET idA download → 200 and digest ${SHA256}`, a.status === 200 && a.sha256 === SHA256,
      `status ${a.status}, sha256 ${a.sha256}`],
    [`GET idB download → 200 and digest ${SHA256}`, b.status === 200 && b.sha256 === SHA256,
      `status ${b.status}, sha256 ${b.sha256}`],
  ];
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-641 doc-register save + shared-object read-back against ${BASE_URL}`);
  console.log(`[§8.A] fixture projectId=${FIXTURE.projectId}, sha256=${SHA256}`);
  await leg("RA-641a", "save HYBRID → 201 with docRegisterId and the probe's sha256", legA);
  await leg("RA-641b", "download idA: 200 byte-identical with cookie, 401 without", legB);
  await leg("RA-641c", "save INSTALL → 201 with a second docRegisterId sharing one object", legC);
  await leg("RA-641d", "download idA and idB: both 200 and byte-identical", legD);
  console.log(failures > 0
    ? `\n[§8.A] ${failures} EBATT-641 leg(s) failed.`
    : "\n[§8.A] all EBATT-641 runtime acceptance legs passed.");
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error(`[§8.A] EBATT-641 probe crashed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  process.exit(1);
});
