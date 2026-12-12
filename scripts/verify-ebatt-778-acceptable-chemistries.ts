/**
 * EBATT-778 §8.A Runtime Acceptance — a specification that permits several chemistries is recorded
 * as several (PRD A2).
 *
 * Why: `preferredChemistry` was one optional enum, so "VRLA, VLA or NiCd are acceptable" was either
 * narrowed to one chemistry (and copied to the project on Confirm) or left empty (and the card marked
 * "Preferred Chemistry MISSING"). The extraction now carries `acceptableChemistries`, a list of two or
 * more satisfies the chemistry gap, and the card lists it. This probe proves it on a real
 * opennext/workerd preview with local D1.
 *
 * Legs (each prints `PASS  RA-778x` / `FAIL  RA-778x`; exit 1 on any FAIL or when no leg ran):
 *   RA-778a  GET /api/v1/project-documents/<M>/status → 200, review, acceptableChemistries
 *            ["VRLA","VLA","NiCd"] and no preferredChemistry (the edge payload is kept).
 *   RA-778b  the real interpretProjectDocument on M: gaps and optionalGaps exclude
 *            preferredChemistry, canStartWorkflow true, params carry the three; read-only.
 *   RA-778c  control, the real interpretProjectDocument on N (no list): gaps include
 *            preferredChemistry; read-only.
 *   RA-778d  the card's own PREFERENCE_FIELDS has the "Acceptable Chemistries" row and its
 *            formatValue of the edge list is "VRLA, VLA, NiCd".
 *   RA-778e  POST /api/v1/projects → 201 (project P).
 *   RA-778f  the real mapper on the edge payload: no chemistryPreference, acceptableChemistries
 *            listed as not saved; POST /api/v1/projects/<P>/requirements → 200, saved has
 *            systemVoltageV and not chemistryPreference.
 *   RA-778g  GET /api/v1/projects/<P> → 200, chemistryPreference null, systemVoltageV 125.
 *   RA-778B  opt-in (RA778_BROWSER=1): the card rehydrated in Chromium (scripts/lib/ebatt-778-card-browser-leg.ts).
 *            Unset, it prints `NOTE  RA-778B NOT EXERCISED`, which is not a pass.
 *   RA-778z  cleanup: the browser leg's thread (only when it seeded one), then P, M and N; 0 rows remain.
 *
 * Falsifiability: with the gap rule reverted RA-778b fails (preferredChemistry stays a gap); with the
 * card row reverted RA-778d fails; an unconditional rule fails RA-778c; a mapper that copied a
 * chemistry fails RA-778f/g.
 *
 * NEVER SELF-SKIPS: a missing E2E_SESSION_COOKIE fails every leg. ISOLATION: two seeded
 * project_document_uploads rows owned by FIXTURE.userId, dated two hours back so they do not count
 * against the upload limit (pattern scripts/lib/ebatt-544-extraction-legs.ts:53-63), and one project P.
 * Cleanup deletes only ids this run recorded. RATE BUDGET: 1 project create + 1 requirements write.
 * NO MODEL CALL in any leg: the extraction is seeded and the tool runs over the read-only localEnv.
 *
 * Usage (local D1 migrated, `npm run preview -- --port 8788`):
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-778-acceptable-chemistries
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { cleanup } from "./lib/ebatt-539-local-d1";
import { localEnv, newLog, problems } from "./lib/ebatt-530-local-d1";
import { deleteThread, ra778B } from "./lib/ebatt-778-card-browser-leg";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { createProjectDocumentTools } from "../src/lib/ai/tools/project-document-tools";
import { buildRequirementsFromExtraction } from "../src/lib/project-documents/extraction-to-requirements";
import { PREFERENCE_FIELDS, formatValue } from "../src/components/ai/cards/project-document-fields";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.RA778_BROWSER === "1";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const SEED_AGE_SECONDS = 7200;
const SEED_FILE_BYTES = 1024;
const SEED_CONFIDENCE = 0.9;
const CHEMISTRY = "preferredChemistry";
const LIST = ["VRLA", "VLA", "NiCd"];
const LIST_TEXT = "VRLA, VLA, NiCd";
const STATED = { projectType: "general", systemVoltage: 125, backupDuration: 8, totalContinuousLoad: 40 };
const LEG_IDS = ["778a", "778b", "778c", "778d", "778e", "778f", "778g", "778z"];

const probe = createProbe("EBATT-778");
const uploadIds: string[] = [];
const projectIds: string[] = [];

/** Untyped wire JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

/** One request as the fixture user; no Origin header; a non-JSON body leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-778 ${method} ${path}` },
  );
  try {
    return { status: res.status, json: JSON.parse(res.text) as Json };
  } catch {
    // An HTML error page: legs assert on the status instead.
    return { status: res.status, json: null };
  }
}

const codeOf = (r: Resp): string => String(r.json?.error?.code ?? "none");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const fields = (items: unknown): string[] =>
  Array.isArray(items) ? items.map((g) => String((g as Json)?.field ?? g)) : [];

/** Seeds one upload row owned by the fixture user; the id is recorded before the insert. */
function seedUpload(name: string, params: object): string {
  const id = crypto.randomUUID();
  uploadIds.push(id);
  const age = sqlInt(SEED_AGE_SECONDS);
  runSqlite(`INSERT INTO project_document_uploads (id, user_id, filename, file_type, r2_key, file_size_bytes,
  status, project_type, extracted_params, extraction_confidence, created_at, updated_at, project_id)
VALUES (${sqlLit(id)}, ${sqlLit(FIXTURE.userId)}, ${sqlLit(`ra-778-${name}.pdf`)}, ${sqlLit("pdf")},
  ${sqlLit(`project-docs/ra-778/${id}.pdf`)}, ${sqlInt(SEED_FILE_BYTES)}, ${sqlLit("review")}, ${sqlLit("general")},
  ${sqlLit(JSON.stringify(params))}, ${SEED_CONFIDENCE}, unixepoch() - ${age}, unixepoch() - ${age}, NULL)`);
  return id;
}

/** The real chat tool over the read-only local-D1 adapter (call shape: verify-ebatt-544 interpret()). */
async function interpret(uploadId: string): Promise<{ out: Json; issues: string[] }> {
  const log = newLog();
  const tool = createProjectDocumentTools(localEnv(log), FIXTURE.userId).interpretProjectDocument;
  if (!tool.execute) throw new Error("interpretProjectDocument has no execute");
  const out = (await tool.execute({ uploadId }, { toolCallId: "ra-778", messages: [] })) as Json;
  return { out, issues: problems(log) };
}

function interpretVerdict(out: Json, issues: string[]): LegVerdict {
  const gaps = Array.isArray(out.gaps) ? (out.gaps as string[]) : null;
  const gate: Json = out.gapAnalysis ?? {};
  const optional = fields(gate.optionalGaps);
  if (issues.length > 0) return `localEnv problems: ${issues.join("; ")}`;
  if (gaps === null || gaps.includes(CHEMISTRY)) return `gaps ${JSON.stringify(gaps)}`;
  if (optional.includes(CHEMISTRY)) return `optionalGaps ${JSON.stringify(optional)}`;
  if (gate.canStartWorkflow !== true) return `canStartWorkflow ${String(gate.canStartWorkflow)}`;
  const list = out.params?.acceptableChemistries;
  return same(list, LIST) ? null : `params.acceptableChemistries ${JSON.stringify(list)}`;
}

/** RA-778a: the stored list comes back through the edge /status route. */
async function statusLeg(uploadId: string): Promise<{ edge: Json | null; verdict: LegVerdict }> {
  const r = await call("GET", `/api/v1/project-documents/${encodeURIComponent(uploadId)}/status`);
  const result: Json = r.json?.result ?? {};
  const params: Json = result.extractedParams ?? {};
  if (r.status !== HTTP_OK || result.status !== "review") {
    return { edge: null, verdict: `status route ${r.status} status=${String(result.status)} code=${codeOf(r)}` };
  }
  if (!same(params.acceptableChemistries, LIST) || CHEMISTRY in params) {
    return { edge: null, verdict: `extractedParams list=${JSON.stringify(params.acceptableChemistries)} preferred=${String(params[CHEMISTRY])}` };
  }
  return { edge: params, verdict: null };
}

function cardDefinitionsLeg(edge: Json): LegVerdict {
  const row = PREFERENCE_FIELDS.find((f) => f.key === "acceptableChemistries");
  if (row?.label !== "Acceptable Chemistries") return `PREFERENCE_FIELDS row ${JSON.stringify(row)}`;
  const shown = formatValue(edge.acceptableChemistries);
  return shown === LIST_TEXT ? null : `formatValue → ${JSON.stringify(shown)}`;
}

async function createProjectLeg(): Promise<{ id: string; verdict: LegVerdict }> {
  const r = await call("POST", "/api/v1/projects", { name: `EBATT-778 RA ${new Date().toISOString()}` });
  const id = r.json?.result?.project?.id;
  if (r.status !== HTTP_CREATED || typeof id !== "string" || id === "") {
    return { id: "", verdict: `POST /api/v1/projects → ${r.status}, error.code ${codeOf(r)}` };
  }
  projectIds.push(id);
  return { id, verdict: null };
}

async function requirementsLeg(edge: Json, uploadId: string, projectId: string): Promise<LegVerdict> {
  const mapped = buildRequirementsFromExtraction({ params: edge, uploadId });
  const values: Json = mapped.body?.values ?? {};
  if ("chemistryPreference" in values) return `mapper wrote chemistryPreference ${String(values.chemistryPreference)}`;
  const listed = mapped.unmapped.some((u) => u.key === "acceptableChemistries" && u.value === LIST_TEXT);
  if (!listed || !mapped.body) return `unmapped ${JSON.stringify(mapped.unmapped)}`;
  const r = await call("POST", `/api/v1/projects/${encodeURIComponent(projectId)}/requirements`, mapped.body);
  const saved: unknown = r.json?.result?.saved;
  if (r.status !== HTTP_OK || !Array.isArray(saved)) return `POST requirements → ${r.status}, error.code ${codeOf(r)}`;
  if (!saved.includes("systemVoltageV") || saved.includes("chemistryPreference")) return `saved ${JSON.stringify(saved)}`;
  return null;
}

async function projectLeg(projectId: string): Promise<LegVerdict> {
  const r = await call("GET", `/api/v1/projects/${encodeURIComponent(projectId)}`);
  const p: Json = r.json?.result?.project ?? {};
  if (r.status !== HTTP_OK) return `GET project → ${r.status}, error.code ${codeOf(r)}`;
  const ok = p.chemistryPreference === null && p.systemVoltageV === STATED.systemVoltage;
  return ok ? null : `chemistryPreference ${JSON.stringify(p.chemistryPreference)} systemVoltageV ${String(p.systemVoltageV)}`;
}

/** Legs a-h and B; `state` carries what RA-778z needs to clean up. */
async function legs(state: { threadSeeded: boolean }): Promise<void> {
  const M = seedUpload("m", { ...STATED, acceptableChemistries: LIST });
  const N = seedUpload("n", STATED);
  let edge: Json | null = null;
  await probe.leg("778a", async (): Promise<LegVerdict> => {
    const res = await statusLeg(M);
    edge = res.edge;
    return res.verdict;
  });
  let output: Json | null = null;
  await probe.leg("778b", async (): Promise<LegVerdict> => {
    const { out, issues } = await interpret(M);
    output = out;
    return interpretVerdict(out, issues);
  });
  await probe.leg("778c", async (): Promise<LegVerdict> => {
    const { out, issues } = await interpret(N);
    if (issues.length > 0) return `localEnv problems: ${issues.join("; ")}`;
    return Array.isArray(out.gaps) && out.gaps.includes(CHEMISTRY) ? null : `gaps ${JSON.stringify(out.gaps)}`;
  });
  const noEdge = "prerequisite RA-778a (edge payload) failed";
  await probe.leg("778d", async (): Promise<LegVerdict> => (edge ? cardDefinitionsLeg(edge) : noEdge));
  let P = "";
  await probe.leg("778e", async (): Promise<LegVerdict> => {
    const created = await createProjectLeg();
    P = created.id;
    return created.verdict;
  });
  const noProject = "prerequisite RA-778e (project id) failed";
  await probe.leg("778f", async (): Promise<LegVerdict> => {
    if (!edge) return noEdge;
    return P ? requirementsLeg(edge, M, P) : noProject;
  });
  await probe.leg("778g", async (): Promise<LegVerdict> => (P ? projectLeg(P) : noProject));
  if (!BROWSER) {
    console.log("NOTE  RA-778B NOT EXERCISED (set RA778_BROWSER=1; Chromium)");
    return;
  }
  await probe.leg("778B", async (): Promise<LegVerdict> => {
    if (!P || !output) return "prerequisite RA-778b output or RA-778e project failed";
    const ctx = { baseUrl: BASE_URL, session: SESSION, projectId: P, uploadId: M, output };
    return ra778B(ctx, () => {
      state.threadSeeded = true;
    });
  });
}

/** RA-778z: thread rows first (only when the browser leg seeded them), then P, M and N. */
function cleanupLeg(state: { threadSeeded: boolean }): void {
  let remaining = 0;
  if (state.threadSeeded) for (const p of projectIds) remaining += deleteThread(p);
  remaining += cleanup(projectIds, uploadIds);
  probe.check("778z", remaining === 0, `${remaining} row(s) remain for ${projectIds.length} project(s), ${uploadIds.length} upload(s)`);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-778 acceptable chemistries against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  const state = { threadSeeded: false };
  try {
    await legs(state);
  } finally {
    try {
      cleanupLeg(state);
    } catch (err) {
      // Recorded, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      probe.fail("778z", `cleanup failed: ${errorText(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => probe.fail("778-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
