/**
 * EBATT-561 §8.A Runtime Acceptance — a calculator re-save into a project files the next revision
 * of that project's current document of the type, not a new document number (#1263).
 *
 * The browser-free legs drive POST /api/v1/doc-register/save on workerd with real local D1 + R2
 * and read the register back from D1:
 *   RA-561a  first IEEE485 save to A → Rev A, E2E-561A-IEEE485-001; one row, current_rev 1.
 *   RA-561b  second IEEE485 save to A → same id and number, Rev B; one row, current_rev 2,
 *            doc_versions rev set {1,2}. Fails on base (base files -002 Rev A).
 *   RA-561c  Pro upgrade (S3, isProUpgrade, parent = a's id) → same number, Rev C, head S3.
 *   RA-561d  H2VENT to A → E2E-561A-H2VENT-001 Rev A; A's IEEE485 still current_rev 3.
 *   RA-561e  IEEE485 to B → E2E-561B-IEEE485-001 Rev A; A's IEEE485 unchanged (project-scoped).
 *   RA-561f  B's IEEE485 set to S5, then IEEE485 to B → E2E-561B-IEEE485-002 Rev A (S5 never revised).
 *   RA-561g  the NON-OWNER saves IEEE485 with projectId A → a different docRegisterId (the route
 *            reroutes to the non-owner's default project); A's head and version count unchanged.
 *   RA-561h  CHAT_TRANSCRIPT to A twice → two distinct numbers, both Rev A (non-calculator type).
 *   RA-561i  H2VENT once more, DCSC_REPORT twice, SLD twice (S1) → each one row, -001 Rev B.
 *            Fails on base.
 * The legs share project A in order: c's Rev C is what d, e and g read as current_rev 3.
 *
 * The opt-in Chromium legs RA-561B1/B2 (RESAVE_BROWSER=1; scripts/lib/ebatt-561-resave-browser-legs.ts,
 * part of this artefact) save from the IEEE 485 page, reload, and save again. They are Tester-run
 * and MANDATORY for this spec; CI has no Chromium. Without the flag they are not printed or counted.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-561<x>` / `FAIL  RA-561<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. No `.github/ra-floor.json` edit.
 *
 * NEVER SELF-SKIPS. A failed seed prints every leg as FAIL and exits 1. A leg that throws fails that
 * leg only; the later legs still run (and fail on a missing prerequisite, naming it).
 *
 * REDIRECTS ARE FAILURES. Every request uses `redirect: "manual"` and `retries: 0`. The one wait is
 * a 429 from the route's in-memory 20-saves/60 s cap (route.ts): a 429 is a refusal before anything
 * is written, so the probe waits its Retry-After (bounded) and sends that save once more.
 *
 * FIXTURE. Seeds three project_contexts rows in local D1 (fixed ids, delete-then-insert,
 * idempotent; not deleted afterwards) owned by the runtime-acceptance fixture user, after deleting
 * their revision_events, doc_versions and doc_register rows. Each save body is unique, so the 30 s
 * idempotency window never absorbs a save. The owner and non-owner sessions come from
 * scripts/seed-runtime-acceptance-e2e.ts, which must run first (CI runs it before RA legs).
 *
 * Exit 0 = every leg run passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        npm run preview   # serves BASE_URL (default http://localhost:8788)
 *        npm run verify -- ebatt-561-calculator-resave-revision-runtime
 *        RESAVE_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-561-calculator-resave-revision-runtime
 */
import { createHash, randomUUID } from "node:crypto";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { probeFetch } from "./lib/probe-fetch";
import { BASE_URL, OWNER_COOKIE, NON_OWNER_COOKIE, check, failRemaining, report, parse, slice } from "./lib/ebatt-547-probe";
import { RESAVE_BROWSER_LEGS, resaveBrowserLegs } from "./lib/ebatt-561-resave-browser-legs";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BROWSER = process.env.RESAVE_BROWSER === "1";
const CI_LEGS = ["RA-561a", "RA-561b", "RA-561c", "RA-561d", "RA-561e", "RA-561f", "RA-561g", "RA-561h", "RA-561i"] as const;
const LEGS: readonly string[] = BROWSER ? [...CI_LEGS, ...RESAVE_BROWSER_LEGS] : CI_LEGS;
const HTTP_CREATED = 201;
const HTTP_TOO_MANY = 429;
/** Upper bound on one 429 wait; the route's window is 60 s. */
const MAX_RETRY_AFTER_S = 65;
const MS_PER_S = 1000;

export const P = {
  a: { id: "561e0000-0000-4000-8000-00000000000a", name: "EBATT-561 Project A", code: "E2E-561A" },
  b: { id: "561e0000-0000-4000-8000-00000000000b", name: "EBATT-561 Project B", code: "E2E-561B" },
  c: { id: "561e0000-0000-4000-8000-00000000000c", name: "EBATT-561 Project C", code: "E2E-561C" },
} as const;
const IDS = [P.a.id, P.b.id, P.c.id].map(sqlText).join(", ");

/** Column list copied from the project_contexts INSERT in seed-runtime-acceptance-e2e.ts. */
function seedSql(): string {
  const values = [P.a, P.b, P.c]
    .map((r) => `(${sqlText(r.id)}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.userId)}, ${sqlText(r.name)}, 'battery', NULL, ${sqlText(r.code)}, datetime('now'), datetime('now'))`)
    .join(",\n  ");
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM revision_events WHERE project_id IN (${IDS});
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${IDS}));
DELETE FROM doc_register WHERE project_id IN (${IDS});
DELETE FROM project_contexts WHERE id IN (${IDS});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
VALUES
  ${values};
SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${IDS});`.trim();
}

interface Saved { status: number; text: string; docRegisterId?: string; docNumber?: string; revisionLetter?: string }
interface SaveOpts { status?: string; cookie?: string; isProUpgrade?: boolean; parentDocRegisterId?: string; leg: string }

function saveForm(projectId: string, docType: string, o: SaveOpts): FormData {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n% EBATT-561 ${o.leg} ${docType} ${randomUUID()}\n%%EOF\n`);
  const form = new FormData();
  form.append("pdfBlob", new Blob([bytes], { type: "application/pdf" }), `${docType}.pdf`);
  form.append("projectId", projectId);
  form.append("docType", docType);
  form.append("status", o.status ?? "S0");
  form.append("sha256", createHash("sha256").update(bytes).digest("hex"));
  form.append("title", `RA-561 ${docType}`);
  if (o.isProUpgrade) form.append("isProUpgrade", "true");
  if (o.parentDocRegisterId) form.append("parentDocRegisterId", o.parentDocRegisterId);
  return form;
}

/** One multipart save; never retried on transport, never follows a redirect; one wait on 429. */
async function save(projectId: string, docType: string, o: SaveOpts): Promise<Saved> {
  for (let attempt = 0; ; attempt += 1) {
    const started = Date.now();
    const res = await probeFetch(
      `${BASE_URL}/api/v1/doc-register/save`,
      { method: "POST", redirect: "manual", headers: { cookie: o.cookie ?? OWNER_COOKIE }, body: saveForm(projectId, docType, o) },
      { retries: 0, label: `EBATT-561 ${o.leg} POST save ${docType}` },
    );
    console.log(`  [${o.leg}] POST save ${docType} → ${res.status} in ${Date.now() - started} ms`);
    if (res.status === HTTP_TOO_MANY && attempt === 0) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || MAX_RETRY_AFTER_S, MAX_RETRY_AFTER_S);
      console.log(`  [${o.leg}] 429 from the save velocity cap; waiting ${wait} s, then one more send`);
      await new Promise((r) => setTimeout(r, wait * MS_PER_S));
      continue;
    }
    const r = (parse(res.text).result ?? {}) as Record<string, unknown>;
    const str = (k: string): string | undefined => (typeof r[k] === "string" ? (r[k] as string) : undefined);
    return { status: res.status, text: res.text, docRegisterId: str("docRegisterId"), docNumber: str("docNumber"), revisionLetter: str("revisionLetter") };
  }
}

/** Null when the save answered 201 with `number` at Rev `letter`; else the mismatch. */
function expectSaved(s: Saved, number: string, letter: string): string | null {
  if (s.status !== HTTP_CREATED) return `status ${s.status}: ${slice(s.text)}`;
  if (s.docNumber !== number || s.revisionLetter !== letter) {
    return `got ${s.docNumber} Rev ${s.revisionLetter}, expected ${number} Rev ${letter}`;
  }
  return null;
}

interface Head { id: string; doc_number: string; current_rev: number; current_status: string }

/** The project's non-withdrawn rows of one docType, as D1 holds them. */
export function heads(projectId: string, docType: string): Head[] {
  return runSql(
    `SELECT id, doc_number, current_rev, current_status FROM doc_register WHERE project_id = ${sqlText(projectId)} AND doc_type = ${sqlText(docType)} AND current_status != 'S5' ORDER BY doc_number`,
  ) as unknown as Head[];
}

function revs(docId: string): number[] {
  return runSql(`SELECT rev_number FROM doc_versions WHERE doc_id = ${sqlText(docId)} ORDER BY rev_number`).map((r) => Number(r.rev_number));
}

/** Null when exactly one row of the type exists with this number and current_rev. */
function oneHead(projectId: string, docType: string, number: string, rev: number): string | null {
  const h = heads(projectId, docType);
  if (h.length !== 1 || h[0].doc_number !== number || Number(h[0].current_rev) !== rev) {
    return `D1 ${docType} rows for ${projectId}: ${JSON.stringify(h)}, expected one ${number} at current_rev ${rev}`;
  }
  return null;
}

const state: { aId?: string } = {};
const needA = (): string => {
  if (!state.aId) throw new Error("prerequisite RA-561a failed (no IEEE485 document on A)");
  return state.aId;
};
const IEEE_A = `${P.a.code}-IEEE485-001`;
const legs: Record<(typeof CI_LEGS)[number], () => Promise<string | null>> = {
  "RA-561a": async () => {
    const s = await save(P.a.id, "IEEE485", { leg: "RA-561a" });
    const bad = expectSaved(s, IEEE_A, "A") ?? oneHead(P.a.id, "IEEE485", IEEE_A, 1);
    if (!bad) state.aId = s.docRegisterId;
    return bad;
  },
  "RA-561b": async () => {
    const aId = needA();
    const s = await save(P.a.id, "IEEE485", { leg: "RA-561b" });
    const bad = expectSaved(s, IEEE_A, "B") ?? oneHead(P.a.id, "IEEE485", IEEE_A, 2);
    if (bad) return bad;
    if (s.docRegisterId !== aId) return `docRegisterId ${s.docRegisterId}, expected a's ${aId}`;
    const r = revs(aId);
    return r.join(",") === "1,2" ? null : `doc_versions rev_number set ${JSON.stringify(r)}, expected [1,2]`;
  },
  "RA-561c": async () => {
    const aId = needA();
    const s = await save(P.a.id, "IEEE485", { leg: "RA-561c", status: "S3", isProUpgrade: true, parentDocRegisterId: aId });
    const bad = expectSaved(s, IEEE_A, "C") ?? oneHead(P.a.id, "IEEE485", IEEE_A, 3);
    if (bad) return bad;
    const st = heads(P.a.id, "IEEE485")[0]?.current_status;
    return st === "S3" ? null : `head current_status ${st}, expected S3`;
  },
  "RA-561d": async () => {
    needA();
    const s = await save(P.a.id, "H2VENT", { leg: "RA-561d" });
    return expectSaved(s, `${P.a.code}-H2VENT-001`, "A") ?? oneHead(P.a.id, "IEEE485", IEEE_A, 3);
  },
  "RA-561e": async () => {
    needA();
    const s = await save(P.b.id, "IEEE485", { leg: "RA-561e" });
    return expectSaved(s, `${P.b.code}-IEEE485-001`, "A") ?? oneHead(P.a.id, "IEEE485", IEEE_A, 3);
  },
  "RA-561f": async () => {
    runSql(`UPDATE doc_register SET current_status = 'S5' WHERE project_id = ${sqlText(P.b.id)} AND doc_type = 'IEEE485'`);
    const s = await save(P.b.id, "IEEE485", { leg: "RA-561f" });
    return expectSaved(s, `${P.b.code}-IEEE485-002`, "A");
  },
  "RA-561g": async () => {
    const aId = needA();
    const before = revs(aId).length;
    const s = await save(P.a.id, "IEEE485", { leg: "RA-561g", cookie: NON_OWNER_COOKIE });
    if (s.status !== HTTP_CREATED) return `status ${s.status}: ${slice(s.text)}`;
    if (!s.docRegisterId || s.docRegisterId === aId) return `non-owner save returned docRegisterId ${s.docRegisterId} (A's IEEE485 is ${aId})`;
    const after = revs(aId).length;
    return oneHead(P.a.id, "IEEE485", IEEE_A, 3) ?? (before === 3 && after === 3 ? null : `A's doc_versions count ${before} → ${after}, expected 3 → 3`);
  },
  "RA-561h": async () => {
    const one = await save(P.a.id, "CHAT_TRANSCRIPT", { leg: "RA-561h" });
    const two = await save(P.a.id, "CHAT_TRANSCRIPT", { leg: "RA-561h" });
    for (const s of [one, two]) {
      if (s.status !== HTTP_CREATED || s.revisionLetter !== "A") return `status ${s.status} Rev ${s.revisionLetter}: ${slice(s.text)}`;
    }
    return one.docNumber && one.docNumber !== two.docNumber ? null : `docNumbers ${one.docNumber} and ${two.docNumber}, expected two distinct`;
  },
  "RA-561i": async () => {
    const problems: string[] = [];
    // [docType, status, expected letter]; SLD saves S1 as SLDSaveButton does (useSaveAiDeliverable.ts).
    const plan: Array<[string, string, string]> = [["H2VENT", "S0", "B"], ["DCSC_REPORT", "S0", "A"], ["DCSC_REPORT", "S0", "B"], ["SLD", "S1", "A"], ["SLD", "S1", "B"]];
    for (const [docType, status, letter] of plan) {
      const bad = expectSaved(await save(P.a.id, docType, { leg: "RA-561i", status }), `${P.a.code}-${docType}-001`, letter);
      if (bad) problems.push(`${docType}: ${bad}`);
    }
    for (const docType of ["H2VENT", "DCSC_REPORT", "SLD"]) {
      const bad = oneHead(P.a.id, docType, `${P.a.code}-${docType}-001`, 2);
      if (bad) problems.push(bad);
    }
    return problems.length ? problems.join(" | ") : null;
  },
};

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message.split("\n")[0] : String(err));

async function runLeg(leg: string, run: () => Promise<string | null>): Promise<void> {
  let problem: string | null;
  try {
    problem = await run();
  } catch (err) {
    problem = `threw: ${reasonOf(err)}`;
  }
  check(leg, problem === null, problem ?? "");
}

async function main(): Promise<void> {
  try {
    const seeded = runSql(seedSql());
    if (Number(seeded[0]?.n) !== 3) throw new Error(`seed left ${JSON.stringify(seeded)}, expected three fixture rows`);
  } catch (err) {
    failRemaining(LEGS, `seed failed: ${reasonOf(err)}`);
    process.exit(1);
  }
  for (const leg of CI_LEGS) await runLeg(leg, legs[leg]);
  if (BROWSER) {
    await resaveBrowserLegs({
      baseUrl: BASE_URL,
      cookie: { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId },
      project: P.c,
      heads: (docType) => heads(P.c.id, docType),
      check,
    });
  }
  report(LEGS.length);
}

void main();
