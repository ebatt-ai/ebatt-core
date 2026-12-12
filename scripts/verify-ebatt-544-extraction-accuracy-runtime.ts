/**
 * EBATT-544 §8.A Runtime Acceptance — an extraction that lists a continuous load but never
 * totals it (audit J1 run 2, #1124) opens the Confirm gate, and one with no load still closes it.
 * Proven on a REAL Workers preview with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `gap-analyzer.test.ts` feeds the analyser a local constant. It never
 * sees the stored row come back through the edge `/status` route (JSON column → wire JSON), or
 * the real `interpretProjectDocument` chat tool read that row from real SQLite and gate it. A
 * payload that differs on the edge (key renames, number/string drift) would pass vitest and
 * still leave Confirm disabled for the user. Sprint 2 (#1124, #1125) adds two more proofs: the
 * real mapper, run on the EDGE payload of a seeded sample-spec row, yields a body the real
 * requirements route accepts and persists (range, sizing basis, EODV, `spec:` provenance); and a
 * legacy error row holding provider text reaches the real chat tool without that text.
 * Sprint 3 (#1125) adds RA-544i (CI: the real engine, an invalid key, needs outbound HTTPS to
 * api.anthropic.com), RA-544F (`RA544_DUMMY_KEY=1`) and RA-544L (`REQUIRE_LLM_LEGS=1`, billed) from
 * `lib/ebatt-544-extraction-legs.ts`. An unset opt-in prints `NOTE  RA-544<x> NOT EXERCISED`, not a pass.
 * Sprint 4 (#1125) adds RA-544B (`RA544_DUMMY_KEY=1 RA544_BROWSER=1`, Playwright Chromium, `PW_CHANNEL=chrome`
 * fallback, from `lib/ebatt-544-browser-leg.ts`); it makes one upload and creates project Q.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-544<x>` / `FAIL  RA-544<x>` with exactly TWO
 * spaces (`scripts/ra-floor-guard.sh` counts `PASS  RA-`). Adding legs only raises the floor.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` (seed leg 0300,
 * `scripts/seed-runtime-acceptance-e2e.ts`) prints every leg as FAIL and exits 1.
 *
 * ISOLATION. The probe seeds its own `project_document_uploads` rows (A: substation, the audit
 * extraction; C: general, no load; R: review, the sample spec; E: error, a legacy provider error)
 * owned by FIXTURE.userId, dated two hours back so they do not count against the upload limit. It
 * creates one project P via `POST /api/v1/projects`. RA-544z deletes P and every seeded row in
 * `finally` through `cleanup`, and only ever ids it recorded. The chat tool runs over
 * `localEnv`, a read-only recording adapter that refuses writes. The default legs use no LLM and
 * no real key; RA-544i makes two unbilled calls with an invalid key. Every HTTP call uses
 * `probeFetch` with `retries: 0`; no `Origin` header is sent.
 *
 * RATE BUDGET. The default legs make no uploads (the rows are seeded); RA-544F and RA-544B make
 * one upload each, under the 5/hour limit. One project create (two with RA-544B) and one
 * requirements write, against 30 writes/min.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-544-extraction-accuracy-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { cleanup } from "./lib/ebatt-539-local-d1";
import { canonical, errorText, localEnv, newLog, problems } from "./lib/ebatt-530-local-d1";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { analyzeGaps } from "../src/lib/project-documents/gap-analyzer";
import { identifyGaps } from "../src/lib/project-documents/extraction-schemas";
import { createProjectDocumentTools } from "../src/lib/ai/tools/project-document-tools";
import { buildRequirementsFromExtraction } from "../src/lib/project-documents/extraction-to-requirements";
import { PROVIDER_TEXT, dummyKeyUploadLeg, liveAccuracyLeg, providerFailureLeg, seed } from "./lib/ebatt-544-extraction-legs";
import { browserUploadLeg } from "./lib/ebatt-544-browser-leg";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const DUMMY_KEY = process.env.RA544_DUMMY_KEY === "1";
const REQUIRE_LLM = process.env.REQUIRE_LLM_LEGS === "1";
const BROWSER = process.env.RA544_BROWSER === "1";
const PREVIEW_CHARS = 200;
const LOAD = "totalContinuousLoad";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;

/** Audit J1 run 2 (#1124): the load is listed but not totalled. Verbatim from SPEC §8.A. */
const AUDIT_J1_RUN2 = {
  projectType: "substation",
  systemVoltage: 108,
  backupDuration: 8,
  preferredChemistry: "VRLA",
  complianceStandards: ["IEEE 485-2020", "IEEE 1188", "IEEE 1375", "IEEE 946"],
  designLifeYears: 10,
  designMarginPercent: 15,
  agingFactor: 1.25,
  ambientTemperature: 30,
  temperatureCompensation: true,
  loadSummary:
    "Standing load (protection/control/comms), continuous, 2500W (~23.15A), 480min; Breaker momentary trip (10 feeders x 5A), momentary, 50A, 1min; Breaker momentary close (10 feeders x 10A), momentary, 100A, 1min",
};

/** A spec that states no load at all: the gate must stay closed. */
const NO_LOAD = { projectType: "general", systemVoltage: 48, backupDuration: 4 };

/** Sample spec (fixture .md:57, :155, :181-182): range 15–30 °C, basis 15 °C, EODV 1.85 Vpc. */
const SAMPLE_SPEC_EXTRACTION = { ...AUDIT_J1_RUN2, ambientTemperature: 15, ambientTemperatureMin: 15, ambientTemperatureMax: 30, endOfDischargeVpc: 1.85 };
/** The shape extraction-bg.ts:121-127 stored before Sprint 3. */
const LEGACY_ERROR = { error: "[B] invalid x-api-key", phase: "extraction" };
const RANGE = { min: 15, max: 30 };
const SIZING_C = 15;
const EODV = 1.85;
const SAVED_FIELDS = ["temperatureRangeC", "sizingTemperatureC", "endOfDischargeVpc"];

const LEGS: Array<[string, string]> = [
  ["RA-544a", "GET /status on seeded row A returns 200, review, and the stored extraction unchanged"],
  ["RA-544b", "real analyzeGaps/identifyGaps on the edge payload: gate open, no totalContinuousLoad gap"],
  ["RA-544c", "real interpretProjectDocument on row A: canStartWorkflow, no totalContinuousLoad gap, read-only"],
  ["RA-544d", "real interpretProjectDocument on row C (no load): gate closed on totalContinuousLoad"],
  ["RA-544e", "POST /api/v1/projects creates the probe's own project (201, id)"],
  ["RA-544f", "real mapper on the edge payload of row R: range/basis/EODV mapped; POST requirements 200 and saved"],
  ["RA-544g", "GET /api/v1/projects/{P}: range {15,30}, sizing 15, EODV 1.85, range provenance spec:<R>"],
  ["RA-544h", "real interpretProjectDocument on legacy error row E: no provider text, retry suggested, read-only"],
  ["RA-544i", "real engine with an invalid key: neutral provider_auth message, provider text only in the log"],
  ["RA-544F", "dummy-key preview: upload fails with the neutral message in /status and doc_extractions; tool shows no provider text"],
  ["RA-544L", "10 real extractions of the sample spec: gate open, range {15,30}, basis 15 (billed)"],
  ["RA-544B", "browser, dummy-key preview: the Assistant's failure message and the page carry no provider text; chat request intercepted"],
  ["RA-544z", "cleanup deletes every row the probe caused; 0 remain"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** An opt-in leg whose flag is unset. A note is not a pass: nothing is added to `passed`. */
function note(id: string, why: string): void {
  console.log(`NOTE  ${id} NOT EXERCISED (${why})`);
}

/** Runs one leg; a throw (probeFetch timeout, wrangler error) becomes that leg's FAIL. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${errorText(error)}`);
  }
}

function fields(items: unknown): string[] {
  return Array.isArray(items) ? items.map((g) => String((g as Json)?.field ?? g)) : [];
}

/** JSON call with the fixture session cookie (shape: verify-ebatt-535 call()); no Origin header. */
async function call(label: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label });
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status/text it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, PREVIEW_CHARS) };
}

/** Runs the real chat tool over the read-only local-D1 adapter (call shape: verify-ebatt-530:158). */
async function interpret(uploadId: string): Promise<{ out: Json; issues: string[] }> {
  const log = newLog();
  const t = createProjectDocumentTools(localEnv(log), FIXTURE.userId).interpretProjectDocument;
  if (!t.execute) throw new Error("interpretProjectDocument has no execute");
  const out = (await t.execute({ uploadId }, { toolCallId: "ra-544", messages: [] })) as Json;
  return { out, issues: problems(log) };
}

async function main(): Promise<void> {
  const A = crypto.randomUUID();
  const C = crypto.randomUUID();
  const R = crypto.randomUUID();
  const E = crypto.randomUUID();
  const uploadIds = [A, C, R, E]; // recorded before the insert, so cleanup covers a half-failed seed
  const projectIds: string[] = [];
  let edge: Json | null = null;
  let P = "";
  let posted = false;
  try {
    await leg("RA-544a", async () => {
      if (!SESSION) return [false, "E2E_SESSION_COOKIE is empty (run the seed first)"];
      seed(A, "a", "review", "substation", AUDIT_J1_RUN2);
      seed(C, "c", "review", "general", NO_LOAD);
      const res = await probeFetch(`${BASE_URL}/api/v1/project-documents/${A}/status`, {
        headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
      }, { retries: 0, label: "RA-544a" });
      const body = JSON.parse(res.text) as Json;
      const result = (body?.result ?? {}) as Json;
      const same = canonical(result.extractedParams) === canonical(AUDIT_J1_RUN2);
      if (res.status === 200 && result.status === "review" && same) edge = result.extractedParams as Json;
      return [edge !== null, `got ${res.status} status=${result.status} same=${same} ${res.text.slice(0, PREVIEW_CHARS)}`];
    });

    await leg("RA-544b", async () => {
      if (!edge) return [false, "no edge payload (RA-544a failed)"];
      const gate = analyzeGaps(edge, "substation");
      const critical = fields(gate.criticalGaps);
      const gaps = identifyGaps(edge);
      const ok = gate.canStartWorkflow && !critical.includes(LOAD) && !gaps.includes(LOAD);
      return [ok, `canStartWorkflow=${gate.canStartWorkflow} critical=[${critical}] identifyGaps=[${gaps}]`];
    });

    await leg("RA-544c", async () => {
      const { out, issues } = await interpret(A);
      const gate = (out.gapAnalysis ?? {}) as Json;
      const gaps = Array.isArray(out.gaps) ? (out.gaps as string[]) : null;
      const ok = gate.canStartWorkflow === true && gaps !== null && !gaps.includes(LOAD) && issues.length === 0;
      return [ok, `canStartWorkflow=${gate.canStartWorkflow} gaps=${JSON.stringify(gaps)} problems=${JSON.stringify(issues)} out=${JSON.stringify(out).slice(0, PREVIEW_CHARS)}`];
    });

    await leg("RA-544d", async () => {
      const { out, issues } = await interpret(C);
      const gate = (out.gapAnalysis ?? {}) as Json;
      const critical = fields(gate.criticalGaps);
      const ok = gate.canStartWorkflow === false && critical.includes(LOAD) && issues.length === 0;
      return [ok, `canStartWorkflow=${gate.canStartWorkflow} critical=[${critical}] problems=${JSON.stringify(issues)} out=${JSON.stringify(out).slice(0, PREVIEW_CHARS)}`];
    });

    await leg("RA-544e", async () => {
      if (!SESSION) return [false, "E2E_SESSION_COOKIE is empty (run the seed first)"];
      const res = await call("RA-544e", "POST", "/api/v1/projects", { name: `EBATT-544 RA ${new Date().toISOString()}` });
      const id = res.json?.result?.project?.id;
      if (res.status === 201 && typeof id === "string" && id !== "") {
        P = id;
        projectIds.push(P);
      }
      return [P !== "", `got ${res.status} ${res.text}`];
    });

    await leg("RA-544f", async () => {
      if (!SESSION) return [false, "E2E_SESSION_COOKIE is empty (run the seed first)"];
      if (!P) return [false, "no project (RA-544e failed)"];
      seed(R, "r", "review", "substation", SAMPLE_SPEC_EXTRACTION);
      const st = await call("RA-544f", "GET", `/api/v1/project-documents/${R}/status`);
      const result = (st.json?.result ?? {}) as Json;
      if (st.status !== 200 || result.status !== "review") return [false, `status route ${st.status} status=${result.status} ${st.text}`];
      const mapped = buildRequirementsFromExtraction({ params: result.extractedParams as Json, uploadId: R });
      const v = (mapped.body?.values ?? {}) as Json;
      const shown = `values=${JSON.stringify(v)} unmapped=${JSON.stringify(mapped.unmapped)}`;
      if (canonical(v.temperatureRangeC) !== canonical(RANGE) || v.sizingTemperatureC !== SIZING_C || v.endOfDischargeVpc !== EODV) {
        return [false, `mapper: ${shown}`];
      }
      const res = await call("RA-544f", "POST", `/api/v1/projects/${P}/requirements`, mapped.body);
      const saved = res.json?.result?.saved;
      posted = res.status === 200 && Array.isArray(saved) && SAVED_FIELDS.every((f) => saved.includes(f));
      return [posted, `POST ${res.status} saved=${JSON.stringify(saved)} ${shown} ${res.text}`];
    });

    await leg("RA-544g", async () => {
      if (!P || !posted) return [false, "no project or no requirements write (RA-544e/f failed)"];
      const res = await call("RA-544g", "GET", `/api/v1/projects/${P}`);
      const p = (res.json?.result?.project ?? {}) as Json;
      const source = p.requirementsProvenance?.temperatureRangeC?.source;
      const ok = res.status === 200 && canonical(p.temperatureRangeC) === canonical(RANGE)
        && p.sizingInputs?.sizingTemperatureC === SIZING_C && p.sizingInputs?.endOfDischargeVpc === EODV
        && source === `spec:${R}`;
      return [ok, `got ${res.status} range=${JSON.stringify(p.temperatureRangeC)} sizing=${JSON.stringify(p.sizingInputs)} provenance=${JSON.stringify(p.requirementsProvenance)}`];
    });

    await leg("RA-544h", async () => {
      if (!SESSION) return [false, "E2E_SESSION_COOKIE is empty (run the seed first)"];
      seed(E, "e", "error", "general", LEGACY_ERROR);
      const { out, issues } = await interpret(E);
      const text = JSON.stringify(out);
      const suggestions = Array.isArray(out.suggestions) ? (out.suggestions as string[]) : [];
      const ok = out.status === "error" && out.failurePhase === "extraction" && !PROVIDER_TEXT.test(text)
        && suggestions.some((s) => s.includes("retryDocumentExtraction")) && issues.length === 0;
      return [ok, `problems=${JSON.stringify(issues)} out=${text.slice(0, PREVIEW_CHARS)}`];
    });

    await leg("RA-544i", providerFailureLeg);
    if (DUMMY_KEY) await leg("RA-544F", () => dummyKeyUploadLeg({ baseUrl: BASE_URL, session: SESSION, track: (id) => uploadIds.push(id), interpret }));
    else note("RA-544F", "RA544_DUMMY_KEY unset; needs a preview started with the dummy key in .dev.vars");
    if (REQUIRE_LLM) await leg("RA-544L", () => liveAccuracyLeg(process.env.ANTHROPIC_API_KEY ?? ""));
    else note("RA-544L", "needs REQUIRE_LLM_LEGS=1 and ANTHROPIC_API_KEY; billed, 20 model calls");
    const trackUpload = (id: string): void => {
      if (!uploadIds.includes(id)) uploadIds.push(id);
    };
    if (DUMMY_KEY && BROWSER) await leg("RA-544B", () => browserUploadLeg({ baseUrl: BASE_URL, session: SESSION, trackProject: (id) => projectIds.push(id), trackUpload }));
    else note("RA-544B", "needs RA544_DUMMY_KEY=1 and RA544_BROWSER=1 (Chromium; a preview started with the dummy key)");
  } finally {
    await leg("RA-544z", async () => {
      const remaining = cleanup(projectIds, uploadIds);
      return [remaining === 0, `${remaining} rows remain`];
    });
  }
}

main()
  .catch((error: unknown) => {
    console.log(`FAIL  RA-544  probe crashed — ${errorText(error)}`);
    failures.push("crash");
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join(", ")}` : ""}`);
    process.exit(failures.length ? 1 : 0);
  });
