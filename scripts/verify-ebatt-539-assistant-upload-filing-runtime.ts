/**
 * EBATT-539 §8.A.1 Runtime Acceptance — an Assistant upload carrying an owned
 * `projectId` is filed to that project's register as a SPECIFICATION, and the
 * project's E1 panel lists it. Proven on a REAL Workers preview with local D1
 * and local R2, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `route-project-filing.test.ts` mocks the filing
 * primitive and `project-filing.test.ts` mocks D1. Neither sees the 5-statement
 * batch land on workerd's D1, the E1 panel render it server-side, or the
 * download route stream the upload's own R2 object back (zero-copy, D-4). That
 * is the drawings-500 class (`.claude/rules/quality-gates.md`).
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-539<x>` / `FAIL  RA-539<x>`
 * with exactly TWO spaces (`scripts/ra-floor-guard.sh` counts `PASS  RA-`).
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` / `E2E_NONOWNER_SESSION`
 * prints every leg as FAIL and exits 1. `LIVE_CONTRACT_ONLY=1` runs RA-539i only
 * (unauthenticated upload → 401, never 5xx), prints SKIP for the rest and
 * writes nothing — the Deployer's post-deploy smoke.
 *
 * ISOLATION. The probe creates its own project (RA-539a) and deletes every row
 * it caused in `finally` (RA-539z), child-first, by the ids the API returned.
 * Every mutating call uses `probeFetch` with `retries: 0`; no `Origin` header is
 * sent; no LLM is used (CI's preview has no Anthropic key, so uploads stay
 * `pending`).
 *
 * SPRINT 5 (RA-539j/k, scripts/lib/ebatt-539-confirm-legs.ts). Confirm & Save to
 * Project citing `spec:<b>` leaves b in `review` for a project b is not filed to
 * (Q) and moves it to `confirmed` for its own project P.
 *
 * RATE BUDGET. 2 owner uploads (b, f) and 2 non-owner uploads (g, h) per run,
 * under the route's 5/hour/user limit. Locally, restart the preview between
 * more than two runs in one hour.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-539-assistant-upload-filing-runtime
 *        LIVE_CONTRACT_ONLY=1 BASE_URL=https://ebatt.ai \
 *          npx tsx scripts/verify-ebatt-539-assistant-upload-filing-runtime.ts
 */
import { probeFetch } from "./lib/probe-fetch";
import { cleanup, count, d1, inList, one, sqlId } from "./lib/ebatt-539-local-d1";
import { runConfirmLegs } from "./lib/ebatt-539-confirm-legs";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
interface Reply { status: number; json: Json | null; text: string }

/** A one-page PDF built in-probe; the #1141 fixture stays out of the §8.A job (plan constraint 5). */
const PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

const LEGS: Array<[string, string]> = [
  ["RA-539a", "owner creates its own project P (201)"],
  ["RA-539b", "owner upload with projectId P is filed: 200, filedDocId, docNumber …-SPECIFICATION-001"],
  ["RA-539c", "local D1 holds the link, the register row, version 1 and the two chained ledger events"],
  ["RA-539d", "/projects/P HTML lists the filed document in the E1 panel"],
  ["RA-539e", "the filed document downloads as the original PDF bytes"],
  ["RA-539f", "identical bytes re-uploaded to P link to the same document (1 register row)"],
  ["RA-539g", "non-owner upload with projectId P is 404 and stores nothing"],
  ["RA-539h", "non-owner upload without projectId is unfiled (unchanged path)"],
  ["RA-539i", "unauthenticated upload is 401, never 5xx"],
  ["RA-539j", "Confirm to a project the upload is not filed to leaves it in review"],
  ["RA-539k", "Confirm citing spec:<b> moves filed upload b to confirmed; non-review f unchanged"],
  ["RA-539z", "cleanup deletes every row the probe caused; 0 remain"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** Runs one leg; a throw (probeFetch timeout, wrangler error) becomes that leg's FAIL. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status it prints.
    return null;
  }
}

/** Validates an API-returned id for SQL use and records it for RA-539z cleanup; "" when absent. */
function track(list: string[], id: unknown): string {
  if (typeof id !== "string" || !id) return "";
  sqlId(id);
  list.push(id);
  return id;
}

const cookie = (session: string): Record<string, string> => ({ cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}` });

async function upload(leg: string, session: string | null, projectId: string | null): Promise<Reply> {
  const fd = new FormData();
  fd.append("file", new File([PDF], "ra-539-spec.pdf", { type: "application/pdf" }));
  if (projectId) fd.append("projectId", projectId);
  const headers: Record<string, string> = session ? cookie(session) : {};
  const res = await probeFetch(`${BASE_URL}/api/v1/project-documents/upload`,
    { method: "POST", headers, body: fd }, { retries: 0, label: `ebatt-539 ${leg}` });
  return { status: res.status, json: parseJson(res.text), text: res.text.slice(0, 300) };
}

/** The E1 panel's markup: from `id="phase-E1"` to its closing tag (PhasePanel.tsx:48-99). */
function e1Section(html: string): string {
  const start = html.indexOf('id="phase-E1"');
  return start < 0 ? "" : html.slice(start, html.indexOf("</section>", start));
}

async function runLive(): Promise<void> {
  for (const [id] of LEGS.filter(([legId]) => legId !== "RA-539i")) console.log(`SKIP  ${id}  LIVE_CONTRACT_ONLY`);
  await leg("RA-539i", unauthenticated);
}

async function unauthenticated(): Promise<[boolean, string]> {
  const res = await upload("RA-539i", null, null);
  return [res.status === 401, `got ${res.status} — ${res.text}`];
}

async function runFull(): Promise<void> {
  const projectIds: string[] = [];
  const uploadIds: string[] = [];
  let P = "";
  let filedDocId = "";
  let uploadB = "";
  let uploadF = "";
  let r2KeyB = "";
  const noProject: [boolean, string] = [false, "no project (RA-539a failed)"];
  const notFiled: [boolean, string] = [false, "no filed document (RA-539b failed)"];
  const docRows = (): number => count(`SELECT COUNT(*) AS n FROM doc_register WHERE project_id = ${sqlId(P)}`);

  try {
    await leg("RA-539a", async () => {
      const res = await probeFetch(`${BASE_URL}/api/v1/projects`, {
        method: "POST",
        headers: { "content-type": "application/json", ...cookie(SESSION) },
        body: JSON.stringify({ name: `EBATT-539 RA ${new Date().toISOString()}` }),
      }, { retries: 0, label: "ebatt-539 RA-539a" });
      P = track(projectIds, parseJson(res.text)?.result?.project?.id);
      return [res.status === 201 && P !== "", `got ${res.status} — ${res.text.slice(0, 300)}`];
    });

    await leg("RA-539b", async () => {
      if (!P) return noProject;
      const res = await upload("RA-539b", SESSION, P);
      const r = res.json?.result ?? {};
      uploadB = track(uploadIds, r.uploadId);
      r2KeyB = typeof r.r2Key === "string" ? r.r2Key : "";
      filedDocId = track([], r.filedDocId);
      const ok = res.status === 200 && r.projectId === P && filedDocId !== ""
        && typeof r.docNumber === "string" && r.docNumber.endsWith("-SPECIFICATION-001")
        && (r.status === "pending" || r.status === "extracting");
      return [ok, `got ${res.status} — ${res.text}`];
    });

    await leg("RA-539c", async () => {
      if (!filedDocId || !uploadB) return notFiled;
      const up = one(`SELECT project_id, superseded_by_doc_register_id FROM project_document_uploads WHERE id = ${sqlId(uploadB)}`);
      if (up?.project_id !== P || up?.superseded_by_doc_register_id !== filedDocId) return [false, `upload row ${JSON.stringify(up)}`];
      const doc = one(`SELECT doc_type, originator, current_rev, current_status, project_id FROM doc_register WHERE id = ${sqlId(filedDocId)}`);
      const docOk = doc?.doc_type === "SPECIFICATION" && doc?.originator === "USER" && Number(doc?.current_rev) === 1
        && doc?.current_status === "S0" && doc?.project_id === P;
      if (!docOk) return [false, `doc_register row ${JSON.stringify(doc)}`];
      const vers = d1(`SELECT rev_number, upload_id, r2_key, file_type FROM doc_versions WHERE doc_id = ${sqlId(filedDocId)}`);
      const v = vers[0];
      const verOk = vers.length === 1 && Number(v.rev_number) === 1 && v.upload_id === uploadB
        && v.r2_key === r2KeyB && v.file_type === "application/pdf";
      if (!verOk) return [false, `doc_versions rows ${JSON.stringify(vers)}`];
      const evs = d1(`SELECT event_type, event_hash, prev_event_hash FROM revision_events WHERE doc_id = ${sqlId(filedDocId)}`);
      const created = evs.find((e) => e.event_type === "DOC_CREATED");
      const version = evs.find((e) => e.event_type === "VERSION_CREATED");
      const evOk = evs.length === 2 && !!created && !!version && version.prev_event_hash === created.event_hash;
      return [evOk, `revision_events ${JSON.stringify(evs)}`];
    });

    await leg("RA-539d", async () => {
      if (!filedDocId) return notFiled;
      // probeFetch buffers the whole streamed body: E1 arrives after the loading.tsx fallback.
      const res = await probeFetch(`${BASE_URL}/projects/${P}`, { method: "GET", headers: cookie(SESSION) },
        { retries: 0, label: "ebatt-539 RA-539d" });
      if (res.status !== 200) return [false, `GET /projects/P got ${res.status} — ${res.text.slice(0, 300)}`];
      const e1 = e1Section(res.text);
      const ok = e1.includes(`data-doc-id="${filedDocId}"`)
        && !e1.includes("No documents filed for this phase yet") && !res.text.includes("No documents yet");
      return [ok, `E1 section (${e1.length} chars): ${e1.slice(0, 300) || "<absent>"}`];
    });

    await leg("RA-539e", async () => {
      if (!filedDocId) return notFiled;
      const res = await probeFetch(`${BASE_URL}/api/v1/doc-register/${filedDocId}/download?projectId=${P}`,
        { method: "GET", headers: cookie(SESSION) }, { retries: 0, label: "ebatt-539 RA-539e" });
      const type = res.headers.get("content-type") ?? "";
      const ok = res.status === 200 && type.startsWith("application/pdf") && res.bytes === PDF.byteLength;
      return [ok, `got ${res.status}, content-type ${type}, ${res.bytes} bytes (want ${PDF.byteLength})`];
    });

    await leg("RA-539f", async () => {
      if (!filedDocId) return notFiled;
      const res = await upload("RA-539f", SESSION, P);
      const r = res.json?.result ?? {};
      uploadF = track(uploadIds, r.uploadId);
      if (res.status !== 200 || !uploadF || r.filedDocId !== filedDocId) return [false, `got ${res.status} — ${res.text}`];
      const up = one(`SELECT project_id, superseded_by_doc_register_id FROM project_document_uploads WHERE id = ${sqlId(uploadF)}`);
      const rows = docRows();
      const ok = rows === 1 && up?.project_id === P && up?.superseded_by_doc_register_id === filedDocId;
      return [ok, `doc_register rows in P ${rows}, second upload row ${JSON.stringify(up)}`];
    });

    await leg("RA-539g", async () => {
      if (!P) return noProject;
      const mine = `SELECT COUNT(*) AS n FROM project_document_uploads WHERE user_id = ${sqlId(FIXTURE.nonOwnerUserId)}`;
      const before = count(mine);
      const res = await upload("RA-539g", NONOWNER, P);
      track(uploadIds, res.json?.result?.uploadId); // only if the route wrongly stored it
      const after = count(mine);
      const rows = docRows();
      const ok = res.status === 404 && res.json?.error?.message === "Project not found" && before === after && rows === 1;
      return [ok, `got ${res.status}, non-owner uploads ${before} → ${after}, doc_register rows in P ${rows} — ${res.text}`];
    });

    await leg("RA-539h", async () => {
      const res = await upload("RA-539h", NONOWNER, null);
      const r = res.json?.result ?? {};
      const uploadH = track(uploadIds, r.uploadId);
      if (res.status !== 200 || !uploadH || r.projectId !== null || r.filedDocId !== null) return [false, `got ${res.status} — ${res.text}`];
      const up = one(`SELECT project_id, superseded_by_doc_register_id FROM project_document_uploads WHERE id = ${sqlId(uploadH)}`);
      const ok = up !== null && up.project_id === null && up.superseded_by_doc_register_id === null;
      return [ok, `upload row ${JSON.stringify(up)}`];
    });

    await leg("RA-539i", unauthenticated);
    await runConfirmLegs(leg, { baseUrl: BASE_URL, session: SESSION, P, uploadB, uploadF, projectIds });
  } finally {
    await leg("RA-539z", async () => {
      const remaining = cleanup(projectIds, uploadIds);
      return [remaining === 0, `${remaining} rows remain for projects (${inList(projectIds)}) uploads (${inList(uploadIds)})`];
    });
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-539 Assistant upload filing against ${BASE_URL}${LIVE_CONTRACT_ONLY ? " (LIVE_CONTRACT_ONLY)" : ""}`);
  if (LIVE_CONTRACT_ONLY) {
    await runLive();
  } else if (!SESSION || !NONOWNER) {
    const detail = "missing E2E_SESSION_COOKIE/E2E_NONOWNER_SESSION — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-539: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-539 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
