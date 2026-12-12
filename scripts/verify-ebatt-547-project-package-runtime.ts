/**
 * EBATT-547 §8.A runtime acceptance — browser-free, deterministic (spec §8.A.1, Sprints 4–6).
 *
 * WHAT THIS PROVES (against a real opennextjs-cloudflare preview: workerd with local D1 +
 * local R2, at BASE_URL), on a project the probe creates for the FIXTURE owner:
 *   - RA-547a precondition: the owner holds 0 credits rows; the new project has a project_code.
 *   - RA-547b at 0 credits POST /api/v1/projects/P/package is 402 with creditsNeeded, and no
 *     PROJECT_PACKAGE row is filed (the pre-flight runs before compose).
 *   - RA-547c a non-owner gets 404 and no session gets 401; still no row.
 *   - RA-547d two 2-credit packs (balance 4, no single pack of 3): 402 "no single credit
 *     pack"; the filed package is withdrawn to S5, the balance stays 4, E6 is not complete.
 *   - RA-547e a funded POST on a zero-document project is 201 with a 1-page cover sheet.
 *   - RA-547f one live PROJECT_PACKAGE row and one package_purchases row (3 credits, no
 *     regeneration window).
 *   - RA-547g the downloadUrl serves a PDF (pdf-lib output survives R2 on workerd).
 *   - RA-547h E6 (stage 10) reads complete.
 *   - RA-547i a readable 2-page IEEE485 is merged, an unreadable FLOOR is listed as skipped,
 *     the N/A slot is not reported missing, and 3 credits are charged.
 *   - RA-547j FIXTURE MUTATION (doc_versions.file_size_bytes set past 25 MiB): 413 with
 *     limitBytes, nothing charged, nothing filed.
 *   - RA-547k the project page links "Generate drawings" to the studio with ?projectId=P.
 *   - RA-547l on a second project Q, the server-rendered page has exactly one "Assemble project
 *     package" button and no role="dialog", and loading it charges nothing and files nothing.
 *   - RA-547m on a third project R with a FIXTURE MUTATION regeneration window, the page shows
 *     Regenerate for an S3 INSTALL (has a producer) and not for an S3 VENDOR_CALC_H2 (none).
 *   - RA-547z cleanup leaves no probe rows (P, Q and R) and no owner credits rows.
 *
 * Opt-in (RA547_BROWSER=1, Playwright Chromium; not in CI and not in the gating count):
 * RA-547B1/B2 click through the dialog on Q; RA-547B3 (opt-in) clicks Regenerate on R's INSTALL
 * (scripts/lib/ebatt-547-browser-legs.ts).
 *
 * WHAT THIS DOES NOT PROVE: the dialog interaction without RA547_BROWSER=1 (J9, B1/B2 opt-in);
 * the raced 409 (unit only); memory and CPU at a real 25 MiB merge; the client-side Regenerate
 * re-render and POST (opt-in RA-547B3).
 *
 * Run: `npm run verify -- ebatt-547-project-package-runtime` with `npm run preview` up
 * (CI: .github/ra-legs/1220-…sh).
 */
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { CREDIT_COSTS } from "../src/lib/credits/types";
import { MAX_PACKAGE_INPUT_BYTES } from "../src/lib/packages/project-package";
import { cleanup, count, d1, inList, one, sqlId } from "./lib/ebatt-539-local-d1";
import { probeFetch } from "./lib/probe-fetch";
import {
  balance, BASE_URL, check, failRemaining, fileDoc, FIXTURE_PDF_PAGES, http, NON_OWNER_COOKIE, OWNER_COOKIE,
  postPackage, readablePdf, report, slice, unreadablePdf,
} from "./lib/ebatt-547-probe";
import { BROWSER_LEGS, browserAssembleLegs, browserRegenerateLeg } from "./lib/ebatt-547-browser-legs";
import { legM, REGEN_LEG } from "./lib/ebatt-547-regen-leg";

const COST = CREDIT_COSTS.project_package;
const IEEE485_LABEL = "IEEE 485 Battery Sizing (eBatt)";
const H2_VENDOR_LABEL = "Vendor H₂ Venting Calculation";
const SMALL_PACK = 2;
const LARGE_PACK = 10;
/** One second past IDEMPOTENCY_WINDOW_SECONDS (30, src/lib/doc-register/save.ts; not exported). */
const IDEMPOTENCY_AGE_SECONDS = 31;
const E6_STAGE = "10";
/** Opt-in RA-547B1/B2/B3; CI never sets it (the leg file is browser-free). */
const BROWSER = process.env.RA547_BROWSER === "1";
const ASSEMBLE_BUTTON = /<button[^>]*id="assemble-project-package"[^>]*>\s*Assemble project package\s*<\/button>/;

const LEGS = {
  a: "RA-547a precondition: owner holds 0 credits rows; POST /api/v1/projects creates P with a project_code",
  b: "RA-547b at 0 credits the package POST is 402 with creditsNeeded; no PROJECT_PACKAGE filed",
  c: "RA-547c non-owner POST is 404 and a POST with no session is 401; no PROJECT_PACKAGE filed",
  d: "RA-547d 2+2 credit packs: 402 'no single credit pack', package withdrawn to S5, balance 4, E6 not complete",
  e: "RA-547e funded POST on a zero-document project is 201, pageCount 1, merged [], IEEE 485 missing, balance +10-3",
  f: "RA-547f one live PROJECT_PACKAGE row; one package_purchases row with 3 credits and no regeneration window",
  g: "RA-547g downloadUrl serves application/pdf starting %PDF-",
  h: "RA-547h GET /api/v1/projects/P reports stage 10 (E6) complete",
  i: "RA-547i readable IEEE485 merged, unreadable FLOOR skipped, N/A H2 slot not missing, pageCount 3, 3 credits charged",
  j: "RA-547j FIXTURE MUTATION file_size_bytes > 25 MiB: 413 with limitBytes, balance and live packages unchanged",
  k: "RA-547k /projects/P HTML links Generate drawings to /design-studio?projectId=P&panel=drawings",
  l: "RA-547l /projects/Q HTML has exactly one Assemble project package button and no dialog; loading the page charges nothing",
  m: REGEN_LEG,
  z: "RA-547z cleanup: no probe rows remain and the owner holds 0 credits rows",
} as const;
const ALL = Object.values(LEGS);

const OWNER = sqlId(FIXTURE.userId);
const ownerCredits = (): number => count(`SELECT COUNT(*) AS n FROM credits WHERE user_id = ${OWNER}`);

function packages(p: string, live: boolean): number {
  return count(
    `SELECT COUNT(*) AS n FROM doc_register WHERE project_id = ${sqlId(p)} AND doc_type = 'PROJECT_PACKAGE'` +
      (live ? " AND current_status != 'S5'" : ""),
  );
}

function grant(credits: number): void {
  d1(
    "INSERT INTO credits (user_id, credit_type, credits_granted, credits_used, credits_remaining, expires) " +
      `VALUES (${OWNER}, 'purchased', ${credits}, 0, ${credits}, FALSE)`,
  );
}

async function stageE6(p: string): Promise<unknown> {
  const res = await http(`/api/v1/projects/${encodeURIComponent(p)}`, { cookie: OWNER_COOKIE });
  return res.body.result?.project?.stageStatuses?.[E6_STAGE];
}

/** RA-547a–c. `ok` is false when the RA-547a precondition failed; dependants then FAIL. */
async function legsAtoC(): Promise<{ project: string | null; ok: boolean }> {
  const credits = ownerCredits();
  const created = await http("/api/v1/projects", {
    method: "POST", cookie: OWNER_COOKIE, json: { name: `RA-547 package ${new Date().toISOString()}` },
  });
  const p = created.body.result?.project?.id ?? null;
  const code = p ? one(`SELECT project_code FROM project_contexts WHERE id = ${sqlId(p)}`)?.project_code : null;
  if (!check(LEGS.a, credits === 0 && created.status === 201 && Boolean(code),
    `owner credits rows = ${credits} (want 0); create → ${created.status} ${slice(created.text)}; project_code = ${String(code)}`)) {
    return { project: p, ok: false };
  }
  const project = p as string;
  const short = await postPackage(project, {}, OWNER_COOKIE, "RA-547b 0 credits");
  check(LEGS.b, short.status === 402 && short.body.error?.details?.creditsNeeded === COST && packages(project, false) === 0,
    `got ${short.status} ${slice(short.text)}; packages = ${packages(project, false)} (want 402, creditsNeeded ${COST}, 0 rows)`);
  const other = await postPackage(project, {}, NON_OWNER_COOKIE, "RA-547c non-owner");
  const anon = await postPackage(project, {}, undefined, "RA-547c no session");
  check(LEGS.c, other.status === 404 && anon.status === 401 && packages(project, false) === 0,
    `non-owner → ${other.status}, no session → ${anon.status}, packages = ${packages(project, false)} (want 404, 401, 0)`);
  return { project, ok: true };
}

async function legD(p: string): Promise<void> {
  grant(SMALL_PACK);
  grant(SMALL_PACK);
  const res = await postPackage(p, {}, OWNER_COOKIE, "RA-547d 2+2 packs");
  const s5 = count(`SELECT COUNT(*) AS n FROM doc_register WHERE project_id = ${sqlId(p)} AND doc_type = 'PROJECT_PACKAGE' AND current_status = 'S5'`);
  const all = packages(p, false);
  const bal = await balance();
  const e6 = await stageE6(p);
  check(LEGS.d, res.status === 402 && (res.body.error?.message ?? "").includes("no single credit pack") &&
    all === 1 && s5 === 1 && bal === 2 * SMALL_PACK && e6 === undefined,
  `got ${res.status} ${slice(res.text)}; packages ${all}, S5 ${s5}; balance ${bal}; E6 ${String(e6)} (want 402, 1, 1, 4, undefined)`);
}

async function legsEtoH(p: string): Promise<void> {
  // Ages RA-547d's withdrawn S5 package out of saveGeneratedDocument's 30 s idempotency window, making
  // deterministic what wrangler's per-call latency did by accident (EBATT-BUGFIX-1279). Open product bug,
  // NOT covered here: that SELECT has no current_status filter, so a funded retry within 30 s of a
  // withdrawal is charged for the S5 document (see docs/architecture-status/EBATT-BUGFIX-1247.md).
  console.log(`[§8.A EBATT-547] RA-547e FIXTURE MUTATION: S5 package doc_versions.created_at -= ${IDEMPOTENCY_AGE_SECONDS}`);
  d1(`UPDATE doc_versions SET created_at = created_at - ${IDEMPOTENCY_AGE_SECONDS}
    WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id = ${sqlId(p)}
      AND doc_type = 'PROJECT_PACKAGE' AND current_status = 'S5')`);
  grant(LARGE_PACK);
  const res = await postPackage(p, {}, OWNER_COOKIE, "RA-547e zero documents");
  const r = res.body.result ?? {};
  const bal = await balance();
  const want = 2 * SMALL_PACK + LARGE_PACK - COST;
  check(LEGS.e, res.status === 201 && r.pageCount === 1 && JSON.stringify(r.merged) === "[]" &&
    Array.isArray(r.missing) && r.missing.includes(IEEE485_LABEL) && bal === want,
  `got ${res.status} ${slice(res.text)}; balance ${bal} (want 201, pageCount 1, merged [], IEEE 485 missing, balance ${want})`);

  const live = packages(p, true);
  const buy = one(`SELECT COUNT(*) AS n, MAX(credits_deducted) AS c, MAX(regeneration_expires_at IS NULL) AS nul
    FROM package_purchases WHERE user_id = ${OWNER} AND project_id = ${sqlId(p)}`);
  check(LEGS.f, live === 1 && Number(buy?.n) === 1 && Number(buy?.c) === COST && Number(buy?.nul) === 1,
    `live packages ${live}; purchases ${JSON.stringify(buy)} (want 1; n 1, c ${COST}, nul 1)`);

  const url = typeof r.downloadUrl === "string" ? r.downloadUrl : "";
  const dl = url ? await http(url, { cookie: OWNER_COOKIE }) : null;
  const type = dl?.headers.get("content-type") ?? "";
  check(LEGS.g, dl?.status === 200 && type.startsWith("application/pdf") && dl.text.startsWith("%PDF-"),
    `GET ${url || "(no downloadUrl)"} → ${dl?.status} ${type} ${JSON.stringify(dl?.text.slice(0, 5))}`);

  const e6 = await stageE6(p);
  check(LEGS.h, e6 === "complete", `stageStatuses["${E6_STAGE}"] = ${String(e6)} (want complete)`);
}

function liveDoc(p: string, docType: string): { id: string; docNumber: string } | null {
  const row = one(`SELECT id, doc_number FROM doc_register WHERE project_id = ${sqlId(p)}
    AND doc_type = '${docType}' AND current_status != 'S5'`);
  return row ? { id: String(row.id), docNumber: String(row.doc_number) } : null;
}

async function legsItoJ(p: string): Promise<void> {
  const calc = await fileDoc(p, "IEEE485", await readablePdf(FIXTURE_PDF_PAGES));
  const floor = await fileDoc(p, "FLOOR", unreadablePdf());
  const ieee = liveDoc(p, "IEEE485");
  const bad = liveDoc(p, "FLOOR");
  const res = await postPackage(p, { notApplicable: ["vendor_calc_h2"] }, OWNER_COOKIE, "RA-547i merge");
  const r = res.body.result ?? {};
  const skipped = Array.isArray(r.skipped) ? (r.skipped as Array<{ docNumber?: string; reason?: string }>) : [];
  const missing = Array.isArray(r.missing) ? (r.missing as string[]) : [];
  const bal = await balance();
  const want = 2 * SMALL_PACK + LARGE_PACK - 2 * COST;
  check(LEGS.i, calc.status < 300 && floor.status < 300 && ieee !== null && bad !== null && res.status === 201 &&
    r.pageCount === 1 + FIXTURE_PDF_PAGES && JSON.stringify(r.merged) === JSON.stringify([ieee?.docNumber]) &&
    skipped.length === 1 && skipped[0].docNumber === bad?.docNumber && skipped[0].reason === "unreadable PDF" &&
    !missing.includes(IEEE485_LABEL) && !missing.includes(H2_VENDOR_LABEL) && bal === want,
  `saves ${calc.status}/${floor.status} (${slice(calc.text)} | ${slice(floor.text)}); docs ${JSON.stringify([ieee, bad])}; ` +
    `package → ${res.status} ${slice(res.text)}; balance ${bal} (want ${want})`);

  const livesBefore = packages(p, true);
  console.log(`[§8.A EBATT-547] RA-547j FIXTURE MUTATION: doc_versions.file_size_bytes = ${MAX_PACKAGE_INPUT_BYTES + 1} on ${ieee?.docNumber}`);
  if (ieee) d1(`UPDATE doc_versions SET file_size_bytes = ${MAX_PACKAGE_INPUT_BYTES + 1} WHERE doc_id = ${sqlId(ieee.id)} AND rev_number = 1`);
  const big = await postPackage(p, {}, OWNER_COOKIE, "RA-547j over limit");
  const after = await balance();
  const livesAfter = packages(p, true);
  check(LEGS.j, ieee !== null && big.status === 413 && big.body.error?.details?.limitBytes === MAX_PACKAGE_INPUT_BYTES &&
    after === want && livesAfter === livesBefore,
  `got ${big.status} ${slice(big.text)}; balance ${after} (want ${want}); live packages ${livesBefore} -> ${livesAfter}`);
}

/** A server-rendered page, not an API envelope, so it takes probeFetch directly rather than `http`. */
async function legK(p: string): Promise<void> {
  const page = await probeFetch(
    `${BASE_URL}/projects/${encodeURIComponent(p)}`,
    { headers: { cookie: OWNER_COOKIE } },
    { label: "§8.A EBATT-547 GET /projects/P", retries: 0 },
  );
  const want = `/design-studio?projectId=${encodeURIComponent(p)}&amp;panel=drawings`;
  check(LEGS.k, page.status === 200 && page.text.includes(want) && !page.text.includes('href="/design-studio?panel=drawings"'),
    `GET /projects/P → ${page.status}; contains new href ${page.text.includes(want)}; old href ${page.text.includes('href="/design-studio?panel=drawings"')}`);
}

/** RA-547l: Q is tracked before any assertion so RA-547z deletes it whatever happens next. */
async function legL(track: (id: string) => void): Promise<string | null> {
  const created = await http("/api/v1/projects", {
    method: "POST", cookie: OWNER_COOKIE, json: { name: `RA-547 assemble ${new Date().toISOString()}` },
  });
  const q = created.body.result?.project?.id ?? null;
  if (q) track(q);
  const before = await balance();
  const page = q
    ? await probeFetch(`${BASE_URL}/projects/${encodeURIComponent(q)}`, { headers: { cookie: OWNER_COOKIE } },
      { label: "§8.A EBATT-547 GET /projects/Q", retries: 0 })
    : null;
  const after = await balance();
  const html = page?.text ?? "";
  const buttons = (html.match(/id="assemble-project-package"/g) ?? []).length;
  const labelled = ASSEMBLE_BUTTON.test(html);
  const dialog = html.includes('role="dialog"');
  const filed = q ? packages(q, false) : -1;
  check(LEGS.l, created.status === 201 && page?.status === 200 && buttons === 1 && labelled && !dialog &&
    before !== null && before === after && filed === 0,
  `create → ${created.status}; GET /projects/Q → ${page?.status}; buttons ${buttons}; labelled ${labelled}; ` +
    `role="dialog" ${dialog}; balance ${before} -> ${after}; packages ${filed} (want 201, 200, 1, true, false, equal, 0)`);
  return q;
}

/** Owner credits rows are deleted only when RA-547a proved the owner started with none. */
function legZ(p: string | null, extra: string[], ownedCredits: boolean): void {
  const ids = [...(p ? [p] : []), ...extra];
  if (ids.length) d1(`DELETE FROM package_purchases WHERE user_id = ${OWNER} AND project_id IN (${inList(ids)})`);
  if (ownedCredits) d1(`DELETE FROM credits WHERE user_id = ${OWNER}`);
  const remaining = ids.length ? cleanup(ids, []) : 0;
  const credits = ownerCredits();
  check(LEGS.z, remaining === 0 && credits === 0, `remaining probe rows ${remaining}; owner credits rows ${credits} (want 0, 0)`);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-547 project package: assemble, file, charge last (preview at ${BASE_URL})`);
  let project: string | null = null;
  let ok = false;
  const extra: string[] = [];
  // B1/B2/B3 only gate when opted in; then a leg that never ran FAILs rather than skipping.
  const gating = [...ALL.filter((leg) => leg !== LEGS.z), ...(BROWSER ? Object.values(BROWSER_LEGS) : [])];
  try {
    ({ project, ok } = await legsAtoC());
    if (project && ok) {
      await legD(project);
      await legsEtoH(project);
      await legsItoJ(project);
      await legK(project);
      const q = await legL((id) => extra.push(id));
      if (BROWSER && q) await browserAssembleLegs({ baseUrl: BASE_URL, session: FIXTURE.sessionId, project: q });
      const r = await legM((id) => extra.push(id));
      if (BROWSER && r) await browserRegenerateLeg({ baseUrl: BASE_URL, session: FIXTURE.sessionId, project: r.project, doc: r.install });
    }
    if (!BROWSER) console.log("NOTE  RA-547B1/B2/B3 need RA547_BROWSER=1 (Playwright Chromium on the preview)");
    failRemaining(gating, "precondition failed (RA-547a, or RA-547l/m created no project Q/R)");
  } catch (err) {
    failRemaining(gating, `probe crashed: ${err instanceof Error ? err.message : String(err)}`);
    console.error(err instanceof Error ? err.stack : String(err));
  } finally {
    try {
      legZ(project, extra, ok);
    } catch (err) {
      failRemaining([LEGS.z], `cleanup crashed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  report(ALL.length + (BROWSER ? Object.keys(BROWSER_LEGS).length : 0));
}

void main();
