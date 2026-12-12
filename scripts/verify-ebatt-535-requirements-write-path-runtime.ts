/**
 * EBATT-535 §8.A.1 Runtime Acceptance — POST /api/v1/projects/{id}/requirements,
 * the single write path for confirmed requirements and D8 sizing inputs with
 * per-field provenance. Proven on a REAL Workers preview with local D1, not a
 * vitest mock.
 *
 * WHY THIS PROBE EXISTS. `src/__tests__/api/project-requirements-route.test.ts`
 * mocks auth and the writer; the Sprint 1/2 suites mock D1. None of them sees the
 * values round-trip through `project_contexts` on workerd — the JSON columns,
 * `sizing_inputs_json`, `requirements_provenance_json` and the provenance
 * currency rule (`requirement-fields.ts` `currentProvenance`) comparing a stored
 * value with a re-read one. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-535<x>` / `FAIL  RA-535<x>`
 * with exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts
 * `PASS  RA-`. Adding legs only raises the floor, so no `.github/ra-floor.json`
 * edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` / `E2E_NONOWNER_SESSION` is a
 * broken harness, not an absent requirement: every leg is printed as FAIL and
 * the probe exits 1. The one exception is `LIVE_CONTRACT_ONLY=1` (below).
 *
 * ISOLATION. The probe creates its OWN project (RA-535a) and never writes to the
 * shared `E2E_PROJECT_ID` other legs assert on. It does not delete it:
 * `project_contexts.user_id` has no FK and CI starts from a fresh D1.
 *
 * FIXTURE. Both session values come from `scripts/seed-runtime-acceptance-e2e.ts`
 * (leg 0300) as RAW tokens; this probe builds `ebatt_session=<value>` itself.
 * The non-owner is a different user in the same tenant. No request sends an
 * `Origin` header, so the auth middleware reaches the cookie check (401, not 403).
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * SPRINT 4 LEGS. RA-535j posts the body the extraction mapper
 * (`src/lib/project-documents/extraction-to-requirements.ts`) builds from
 * ORACLE_EXTRACTION and reads it back — the mapper → route chain. RA-535k reads
 * the server-rendered `/projects/{id}` HTML and checks the Project requirements
 * card rows show what RA-535j wrote, so it runs after RA-535j.
 *
 * LIVE_CONTRACT_ONLY=1 runs RA-535i only (an unauthenticated POST → 401, never
 * 5xx), prints SKIP for the rest and writes nothing — the Deployer's post-deploy
 * smoke (precedent `verify-placement-overrides-runtime.ts`).
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-535-requirements-write-path-runtime
 *        LIVE_CONTRACT_ONLY=1 BASE_URL=https://ebatt.ai \
 *          npx tsx scripts/verify-ebatt-535-requirements-write-path-runtime.ts
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { REQUIREMENT_FIELDS, SIZING_INPUT_FIELDS } from "../src/lib/project-context/requirement-fields";
import { buildRequirementsFromExtraction } from "../src/lib/project-documents/extraction-to-requirements";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

const SOURCE = "spec:ra-535-fixture";
/** A syntactically valid id; the 401 fires before any lookup. */
const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";

/** Mirrors SAMPLE_SPEC_REQUIREMENTS (#1141 seed-zero-reentry-e2e.ts:32-49) plus the sample spec §6.5 table. */
const FULL_VALUES = {
  application: "substation",
  systemVoltageV: 108,
  backupTimeMinutes: 480,
  temperatureRangeC: { min: 15, max: 30 },
  chemistryPreference: "VRLA",
  loadProfile: {
    presetId: null,
    steps: [
      { durationMinutes: 1, loadKw: 7.9, label: "Standing + breaker trip" },
      { durationMinutes: 478, loadKw: 2.5, label: "Standing load" },
      { durationMinutes: 1, loadKw: 13.3, label: "Standing + breaker close" },
    ],
  },
  standards: ["IEEE-485"],
  redundancy: "2N",
  agingFactor: 1.25,
  endOfDischargeVpc: 1.85,
  designMarginFactor: 1.15,
  designLifeYears: 10,
  sizingTemperatureC: 15,
} as const;

/** What a correct extraction of the sample spec yields with today's extraction schema (SPEC §8.A.1). */
const ORACLE_EXTRACTION = {
  projectType: "substation",
  systemVoltage: 108,
  backupDuration: 8,
  preferredChemistry: "VRLA",
  complianceStandards: ["IEEE 485-2020", "IEEE 1188 (latest)", "IEEE 1375 (latest)"],
  agingFactor: 1.25,
  designMarginPercent: 15,
  designLifeYears: 10,
  ambientTemperature: 15,
  totalContinuousLoad: 23.15,
};
const ORACLE_EXPECTED: Record<string, unknown> = {
  application: "substation", systemVoltageV: 108, backupTimeMinutes: 480, chemistryPreference: "VRLA",
  standards: ["IEEE-485", "IEEE-1375"], agingFactor: 1.25, designMarginFactor: 1.15,
  designLifeYears: 10, sizingTemperatureC: 15,
  loadProfile: { presetId: null, steps: [{ durationMinutes: 480, loadKw: 2.5002, label: "Total continuous load" }] },
};
const UPLOAD_SOURCE = "spec:ra-535-upload";
/** Project requirements card row → anchor text after RA-535j (System voltage is back to 108 from RA-535d's 110). */
const CARD_ROWS: Array<[string, string]> = [
  ["System voltage", "108 V"],
  ["Standards", "IEEE-485, IEEE-1375"],
  ["Aging factor", "1.25"],
  ["Design margin", "15 %"],
  ["Design life", "10 years"],
  ["Sizing temperature", "15 °C"],
];

const EMPTY_SIZING = {
  agingFactor: null, endOfDischargeVpc: null, designMarginFactor: null, designLifeYears: null, sizingTemperatureC: null,
};

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-535a", "owner creates its own project; sizingInputs all null, provenance {}"],
  ["RA-535b", "owner POST requirements with 13 fields returns 200 and saves all 13"],
  ["RA-535c", "GET returns every value and a spec provenance entry per field"],
  ["RA-535d", "PATCH systemVoltageV drops its provenance, keeps backupTimeMinutes (currency rule)"],
  ["RA-535e", "out-of-bounds agingFactor is 400 and leaves 1.25 stored"],
  ["RA-535f", "source \"model\" is 400"],
  ["RA-535g", "PATCH sizingInputs is 400 (single write path, D2)"],
  ["RA-535h", "non-owner POST is 404 and the owner still sees 1.25"],
  ["RA-535i", "unauthenticated POST is 401, never 5xx"],
  ["RA-535j", "extraction mapper body POSTs 200 and reads back ORACLE_EXPECTED (incl. the continuous-load step) with spec provenance"],
  ["RA-535k", "/projects/{id} HTML shows the written values in the Project requirements rows"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

async function call(
  leg: string,
  method: string,
  path: string,
  opts: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    { retries: 0, label: `ebatt-535 ${leg}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status/shape it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
}

/** Runs one leg; a thrown probeFetch timeout becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const reqPath = (id: string): string => `/api/v1/projects/${id}/requirements`;
const projPath = (id: string): string => `/api/v1/projects/${id}`;

async function ownerGet(label: string, id: string): Promise<Json | null> {
  const res = await call(label, "GET", projPath(id), { cookie: SESSION });
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

/** First field whose value or provenance differs from FULL_VALUES, or null when all match. */
function firstMismatch(project: Json): string | null {
  const sizing = new Set<string>(SIZING_INPUT_FIELDS);
  for (const f of REQUIREMENT_FIELDS) {
    const expected = FULL_VALUES[f];
    const actual = sizing.has(f) ? project.sizingInputs?.[f] : project[f];
    if (!isDeepStrictEqual(actual, expected)) return `${f}: value ${JSON.stringify(actual)}`;
    const entry = project.requirementsProvenance?.[f];
    if (entry?.source !== SOURCE) return `${f}: provenance ${JSON.stringify(entry)}`;
    if (!isDeepStrictEqual(entry.value, expected)) return `${f}: provenance value ${JSON.stringify(entry.value)}`;
  }
  return null;
}

/** First ORACLE_EXPECTED field whose value or provenance source differs, or null when all match. */
function firstOracleMismatch(project: Json): string | null {
  const sizing = new Set<string>(SIZING_INPUT_FIELDS);
  for (const [f, expected] of Object.entries(ORACLE_EXPECTED)) {
    const actual = sizing.has(f) ? project.sizingInputs?.[f] : project[f];
    if (!isDeepStrictEqual(actual, expected)) return `${f}: value ${JSON.stringify(actual)}`;
    const entry = project.requirementsProvenance?.[f];
    if (entry?.source !== UPLOAD_SOURCE) return `${f}: provenance ${JSON.stringify(entry)}`;
  }
  return null;
}

/** Anchor text of the card row `data-field="<label>"`, or null when the row is absent. */
function cardRowText(html: string, label: string): string | null {
  const i = html.indexOf(`data-field="${label}"`);
  if (i < 0) return null;
  const j = html.indexOf("</a>", i);
  if (j < 0) return null;
  return html.slice(html.lastIndexOf(">", j) + 1, j).trim();
}

async function runLive(): Promise<void> {
  for (const [id] of LEGS.filter(([legId]) => legId !== "RA-535i")) console.log(`SKIP  ${id}  LIVE_CONTRACT_ONLY`);
  await leg("RA-535i", async () => {
    const res = await call("RA-535i", "POST", reqPath(PLACEHOLDER_ID), { body: { values: { agingFactor: 1.1 }, source: "user" } });
    return [res.status === 401 && res.json?.error?.type === "authentication_error", `got ${res.status} — ${res.text}`];
  });
}

async function runFull(): Promise<void> {
  let projectId = "";
  await leg("RA-535a", async () => {
    const res = await call("RA-535a", "POST", "/api/v1/projects", {
      cookie: SESSION, body: { name: `EBATT-535 RA ${new Date().toISOString()}` },
    });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" ? p.id : "";
    const ok = res.status === 201 && projectId !== "" && isDeepStrictEqual(p.sizingInputs, EMPTY_SIZING)
      && isDeepStrictEqual(p.requirementsProvenance, {});
    return [ok, `got ${res.status}, sizingInputs ${JSON.stringify(p?.sizingInputs)}, provenance ${JSON.stringify(p?.requirementsProvenance)} — ${res.text}`];
  });
  const noProject: [boolean, string] = [false, "no project (RA-535a failed)"];

  await leg("RA-535b", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-535b", "POST", reqPath(projectId), { cookie: SESSION, body: { values: FULL_VALUES, source: SOURCE } });
    const saved: unknown = res.json?.result?.saved;
    const ok = res.status === 200 && Array.isArray(saved)
      && isDeepStrictEqual([...saved].sort(), [...REQUIREMENT_FIELDS].sort())
      && res.json?.metadata?.standard === "EBATT-535";
    return [ok, `got ${res.status}, saved ${JSON.stringify(saved)} — ${res.text}`];
  });

  await leg("RA-535c", async () => {
    if (!projectId) return noProject;
    const p = await ownerGet("RA-535c", projectId);
    if (!p) return [false, "owner GET did not return 200 with a project"];
    const miss = firstMismatch(p);
    return [miss === null, `first mismatch ${miss}`];
  });

  await leg("RA-535d", async () => {
    if (!projectId) return noProject;
    const patch = await call("RA-535d", "PATCH", projPath(projectId), { cookie: SESSION, body: { systemVoltageV: 110 } });
    if (patch.status < 200 || patch.status >= 300) return [false, `PATCH got ${patch.status} — ${patch.text}`];
    const p = await ownerGet("RA-535d", projectId);
    const prov = p?.requirementsProvenance ?? {};
    const ok = p?.systemVoltageV === 110 && prov.systemVoltageV === undefined && prov.backupTimeMinutes?.source === SOURCE;
    return [ok, `systemVoltageV ${p?.systemVoltageV}, provenance ${JSON.stringify(prov)}`];
  });

  await leg("RA-535e", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-535e", "POST", reqPath(projectId), { cookie: SESSION, body: { values: { agingFactor: 3 }, source: "user" } });
    const p = await ownerGet("RA-535e", projectId);
    const ok = res.status === 400 && res.json?.error?.type === "validation_error" && p?.sizingInputs?.agingFactor === 1.25;
    return [ok, `got ${res.status}, stored agingFactor ${p?.sizingInputs?.agingFactor} — ${res.text}`];
  });

  await leg("RA-535f", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-535f", "POST", reqPath(projectId), { cookie: SESSION, body: { values: { agingFactor: 1.2 }, source: "model" } });
    return [res.status === 400 && res.json?.error?.type === "validation_error", `got ${res.status} — ${res.text}`];
  });

  await leg("RA-535g", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-535g", "PATCH", projPath(projectId), {
      cookie: SESSION, body: { sizingInputs: { ...EMPTY_SIZING, agingFactor: 1.1 } },
    });
    return [res.status === 400, `got ${res.status} — ${res.text}`];
  });

  await leg("RA-535h", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-535h", "POST", reqPath(projectId), { cookie: NONOWNER, body: { values: { agingFactor: 1.1 }, source: "user" } });
    const p = await ownerGet("RA-535h", projectId);
    const ok = res.status === 404 && res.json?.error?.message === "Project not found" && p?.sizingInputs?.agingFactor === 1.25;
    return [ok, `got ${res.status}, owner sees agingFactor ${p?.sizingInputs?.agingFactor} — ${res.text}`];
  });

  await leg("RA-535i", async () => {
    const res = await call("RA-535i", "POST", reqPath(projectId || PLACEHOLDER_ID), { body: { values: { agingFactor: 1.1 }, source: "user" } });
    return [res.status === 401 && res.json?.error?.type === "authentication_error", `got ${res.status} — ${res.text}`];
  });

  await leg("RA-535j", async () => {
    if (!projectId) return noProject;
    const mapped = buildRequirementsFromExtraction({ params: ORACLE_EXTRACTION, uploadId: "ra-535-upload" });
    const unmapped = JSON.stringify(mapped.unmapped);
    if (!mapped.body) return [false, `mapper returned no body; unmapped ${unmapped}`];
    const hasStd = mapped.unmapped.some((u) => u.key === "complianceStandards" && u.value === "IEEE 1188 (latest)");
    if (!hasStd) return [false, `unmapped lacks IEEE 1188 (latest): ${unmapped}`];
    const res = await call("RA-535j", "POST", reqPath(projectId), { cookie: SESSION, body: mapped.body });
    if (res.status !== 200) return [false, `POST got ${res.status} — ${res.text}`];
    const p = await ownerGet("RA-535j", projectId);
    if (!p) return [false, "owner GET did not return 200 with a project"];
    const miss = firstOracleMismatch(p);
    return [miss === null, `first mismatch ${miss}`];
  });

  await leg("RA-535k", async () => {
    if (!projectId) return noProject;
    // probeFetch directly: call() truncates the body, and the card rows sit deep in the page HTML.
    const res = await probeFetch(
      `${BASE_URL}/projects/${projectId}`,
      { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` } },
      { retries: 0, label: "ebatt-535 RA-535k" },
    );
    if (res.status !== 200) return [false, `GET /projects/{id} got ${res.status} — ${res.text.slice(0, 300)}`];
    for (const [label, expected] of CARD_ROWS) {
      const found = cardRowText(res.text, label);
      if (found === null) return [false, `row ${label} not in HTML`];
      if (found !== expected) return [false, `row ${label}: expected ${JSON.stringify(expected)}, found ${JSON.stringify(found)}`];
    }
    return [true, ""];
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-535 requirements write path against ${BASE_URL}${LIVE_CONTRACT_ONLY ? " (LIVE_CONTRACT_ONLY)" : ""}`);
  if (LIVE_CONTRACT_ONLY) {
    await runLive();
  } else if (!SESSION || !NONOWNER) {
    const detail = "missing E2E_SESSION_COOKIE/E2E_NONOWNER_SESSION — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-535: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-535 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
