/**
 * EBATT-540 §8.A.1 Runtime Acceptance — the IEEE 485 round trip on a REAL
 * Workers preview with local D1, not a vitest mock: an IEEE save keeps the
 * project's temperature range (#1126), and the result D1 stored and the Worker
 * served passes the restore guard (#1127).
 *
 * WHY THIS PROBE EXISTS. `src/__tests__/project-context/calculator-hydrate.test.ts`
 * runs the real hydrate/patch functions on hand-built records; the component
 * tests stub `calculator-hydrate` outright. None of them sees the stored
 * `ieee485Result` JSON round-trip through `project_contexts` on workerd, nor the
 * PATCH route applying the real `buildIEEE485Patch` body next to requirements
 * written with provenance. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-540<x>` / `FAIL  RA-540<x>`
 * with exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts
 * `PASS  RA-`. Adding legs only raises the floor, so no `.github/ra-floor.json`
 * edit accompanies this probe.
 *
 * D8 WRITE-BACK (RA-540h–j, Sprint 3). The real `buildIEEE485SizingWrite` turns
 * a one-field change (aging 1.25 → 1.3) into the requirements body; the route
 * must save only that field, restamp only its provenance `calculator:ieee485`,
 * and leave EODV, margin, the range and the stored result untouched, so the
 * next hydrate pre-fills 1.3 and still restores the result.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an
 * absent requirement: every leg is printed as FAIL and the probe exits 1. A leg
 * whose prerequisite failed prints FAIL naming that prerequisite. There is no
 * LIVE_CONTRACT_ONLY mode (SPEC D-13): every leg writes or needs a session.
 *
 * ISOLATION. The probe creates its OWN project (RA-540a) and never writes to the
 * shared `E2E_PROJECT_ID` other legs assert on. It does not delete it:
 * `project_contexts.user_id` has no FK and CI starts from a fresh D1.
 *
 * FIXTURE. The session comes from `scripts/seed-runtime-acceptance-e2e.ts`
 * (leg 0300) as a RAW token; this probe builds `ebatt_session=<value>` itself.
 * No request sends an `Origin` header. The requirement values are the #1141
 * seed's SAMPLE_SPEC_REQUIREMENTS (importing it does not run that seed's main)
 * plus the D8 inputs below. Real `src/` functions build the form, the PATCH and
 * the D8 write.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-540-ieee485-roundtrip-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { SAMPLE_SPEC_REQUIREMENTS } from "./seed-zero-reentry-e2e";
import {
  buildIEEE485Patch,
  hydrateIEEE485FromProject,
  type IEEE485Hydration,
} from "../src/lib/project-context/calculator-hydrate";
import {
  buildIEEE485SizingWrite,
  IEEE485_REQUIREMENTS_SOURCE,
  type IEEE485SizingForm,
} from "../src/lib/project-context/ieee485-sizing-write";
import type { ProjectContext } from "../src/lib/project-context/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

const SOURCE = "spec:ra-540-fixture";
/** D8 inputs confirmed next to the sample requirements. No sizingTemperatureC, so the range minimum supplies 15. */
const D8_VALUES = { agingFactor: 1.25, endOfDischargeVpc: 1.85, designMarginFactor: 1.15 } as const;
const EXPECTED_RANGE = { min: 15, max: 30 };
/** The one D8 input the write-back legs change (RA-540h–j). */
const CHANGED_AGING = "1.3";

/**
 * The Cosmic caller's hydration defaults (CosmicIEEE485SizingCalculator.tsx:356-366):
 * the hook's initial state (useIEEE485CalculatorState.ts:157-165, src/lib/config.ts:10-11)
 * and a deliberately empty `loads`.
 */
const DEFAULTS: IEEE485Hydration = {
  batteryType: "vrla",
  industry: "dataCenter",
  systemVoltage: "48",
  temperature: "25",
  designMargin: "1.15",
  loads: [],
};

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-540a", "owner creates its own project (201 with an id)"],
  ["RA-540b", "POST requirements with the sample values + D8 inputs returns 200"],
  ["RA-540c", "hydrate of the GET project pre-fills 15 / 1.15 / 1.25 / 1.85 / 108 V / 3 loads, no savedResult"],
  ["RA-540d", "POST /api/v1/calculate/ieee485 with the hydrated form returns 200, requiredCellCapacity > 0"],
  ["RA-540e", "PATCH with the real buildIEEE485Patch body returns 200; the body has no temperatureRangeC or stageStatuses"],
  ["RA-540f", "GET keeps temperatureRangeC {15,30} with spec provenance and stores the calculated result (#1126)"],
  ["RA-540g", "hydrate of the GET project restores savedResult with RA-540d's requiredCellCapacity (#1127)"],
  ["RA-540h", "the real buildIEEE485SizingWrite sends only agingFactor 1.3; POST requirements saves [agingFactor]"],
  ["RA-540i", "GET: agingFactor 1.3 from calculator:ieee485; EODV, margin and the range keep spec provenance"],
  ["RA-540j", "hydrate of the GET project pre-fills agingFactor 1.3 and still restores RA-540d's result"],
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
  body?: unknown,
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`,
  };
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-540 ${leg}` },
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

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const prerequisite = (id: string): [boolean, string] => [false, `prerequisite ${id} failed`];

async function ownerGet(label: string, id: string): Promise<Json | null> {
  const res = await call(label, "GET", projPath(id));
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

/** First hydrated form field that differs from RA-540c's expectation, or null when all match. */
function firstFormMismatch(form: IEEE485Hydration): string | null {
  const expected: Record<string, string> = {
    temperature: "15", designMargin: "1.15", agingFactor: "1.25", endOfDischargeVoltage: "1.85", systemVoltage: "108",
  };
  for (const [key, value] of Object.entries(expected)) {
    const actual = (form as unknown as Record<string, unknown>)[key];
    if (actual !== value) return `${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(actual)}`;
  }
  if (form.loads.length !== 3) return `loads.length ${form.loads.length}`;
  if ("savedResult" in form) return "savedResult present before any calculation";
  return null;
}

/** What the D8 write-back legs need from RA-540a–g; null when RA-540g did not pass. */
interface WriteBackPrior {
  projectId: string;
  form: IEEE485Hydration;
  requiredCellCapacity: number;
}

const toSizingForm = (f: IEEE485Hydration): IEEE485SizingForm => ({
  temperature: f.temperature,
  designMargin: f.designMargin,
  agingFactor: f.agingFactor ?? "",
  endOfDischargeVoltage: f.endOfDischargeVoltage ?? "",
});

/** The D8 fields the write-back must not restamp, with the values RA-540b confirmed. */
function untouchedSizingMismatch(p: Json): string | null {
  const kept: Array<[string, number]> = [
    ["endOfDischargeVpc", D8_VALUES.endOfDischargeVpc],
    ["designMarginFactor", D8_VALUES.designMarginFactor],
  ];
  for (const [field, value] of kept) {
    const actual = p.sizingInputs?.[field];
    const source = p.requirementsProvenance?.[field]?.source;
    if (actual !== value || source !== SOURCE) {
      return `${field} ${JSON.stringify(actual)} from ${JSON.stringify(source)}, expected ${value} from ${SOURCE}`;
    }
  }
  const rangeSource = p.requirementsProvenance?.temperatureRangeC?.source;
  if (!isDeepStrictEqual(p.temperatureRangeC, EXPECTED_RANGE) || rangeSource !== SOURCE) {
    return `temperatureRangeC ${JSON.stringify(p.temperatureRangeC)} from ${JSON.stringify(rangeSource)}`;
  }
  return null;
}

/** RA-540h–j: the D8 write-back round trip. Every leg fails on its prerequisite when `prior` is null. */
async function runWriteBackLegs(prior: WriteBackPrior | null): Promise<void> {
  let saved = false;
  await leg("RA-540h", async () => {
    if (!prior) return prerequisite("RA-540g");
    const opened = toSizingForm(prior.form);
    const body = buildIEEE485SizingWrite(opened, { ...opened, agingFactor: CHANGED_AGING });
    const expected = { values: { agingFactor: 1.3 }, source: "calculator:ieee485" };
    if (!isDeepStrictEqual(body, expected)) return [false, `built body ${JSON.stringify(body)}`];
    const res = await call("RA-540h", "POST", `${projPath(prior.projectId)}/requirements`, body);
    const fields = res.json?.result?.saved;
    saved = res.status === 200 && isDeepStrictEqual(fields, ["agingFactor"]);
    return [saved, `got ${res.status}, saved ${JSON.stringify(fields)} — ${res.text}`];
  });

  let reread: Json | null = null;
  await leg("RA-540i", async () => {
    if (!prior || !saved) return prerequisite("RA-540h");
    reread = await ownerGet("RA-540i", prior.projectId);
    if (!reread) return [false, "owner GET did not return 200 with a project"];
    const aging = reread.sizingInputs?.agingFactor;
    const agingSource = reread.requirementsProvenance?.agingFactor?.source;
    if (aging !== 1.3 || agingSource !== IEEE485_REQUIREMENTS_SOURCE) {
      return [false, `agingFactor ${JSON.stringify(aging)} from ${JSON.stringify(agingSource)}`];
    }
    const miss = untouchedSizingMismatch(reread);
    return [miss === null, `restamped or changed: ${miss}`];
  });

  await leg("RA-540j", async () => {
    if (!prior || !reread) return prerequisite("RA-540i");
    const hydrated = hydrateIEEE485FromProject(reread as ProjectContext, DEFAULTS);
    const restored = hydrated.savedResult?.requiredCellCapacity;
    const ok = hydrated.agingFactor === CHANGED_AGING && restored === prior.requiredCellCapacity;
    return [ok, `agingFactor ${JSON.stringify(hydrated.agingFactor)}, savedResult requiredCellCapacity `
      + `${JSON.stringify(restored)} vs ${prior.requiredCellCapacity}`];
  });
}

async function run(): Promise<void> {
  let projectId = "";
  let form: IEEE485Hydration | null = null;
  let project: Json | null = null;
  let calcResult: Json | null = null;
  let patched = false;

  await leg("RA-540a", async () => {
    const res = await call("RA-540a", "POST", "/api/v1/projects", { name: `RA-540 probe ${new Date().toISOString()}` });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" ? p.id : "";
    return [res.status === 201 && projectId !== "", `got ${res.status} — ${res.text}`];
  });

  let requirementsOk = false;
  await leg("RA-540b", async () => {
    if (!projectId) return prerequisite("RA-540a");
    const res = await call("RA-540b", "POST", `${projPath(projectId)}/requirements`, {
      values: { ...SAMPLE_SPEC_REQUIREMENTS, ...D8_VALUES },
      source: SOURCE,
    });
    requirementsOk = res.status === 200;
    return [requirementsOk, `got ${res.status} — ${res.text}`];
  });

  await leg("RA-540c", async () => {
    if (!requirementsOk) return prerequisite("RA-540b");
    project = await ownerGet("RA-540c", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    form = hydrateIEEE485FromProject(project as ProjectContext, DEFAULTS);
    const miss = firstFormMismatch(form);
    return [miss === null, `first mismatch ${miss}`];
  });

  await leg("RA-540d", async () => {
    if (!form) return prerequisite("RA-540c");
    // The body the hook sends (useIEEE485CalculatorState.ts:765-785) for RA-540c's form.
    const res = await call("RA-540d", "POST", "/api/v1/calculate/ieee485", {
      loads: form.loads,
      batteryType: form.batteryType,
      temperature: parseFloat(form.temperature),
      designMargin: parseFloat(form.designMargin),
      systemVoltage: parseFloat(form.systemVoltage),
      agingFactor: parseFloat(form.agingFactor ?? ""),
      endOfDischargeVoltage: parseFloat(form.endOfDischargeVoltage ?? ""),
    });
    const r = res.json?.result;
    const ok = res.status === 200 && typeof r?.requiredCellCapacity === "number" && r.requiredCellCapacity > 0;
    if (ok) calcResult = r;
    return [ok, `got ${res.status}, requiredCellCapacity ${JSON.stringify(r?.requiredCellCapacity)} — ${res.text}`];
  });

  await leg("RA-540e", async () => {
    if (!calcResult || !form || !project) return prerequisite("RA-540d");
    const patch = buildIEEE485Patch({
      batteryType: form.batteryType,
      industry: form.industry,
      systemVoltage: form.systemVoltage,
      ieee485Result: calcResult,
      currentStage: project.stage,
      currentApplication: project.application,
    });
    if ("temperatureRangeC" in patch) return [false, `built patch carries temperatureRangeC ${JSON.stringify(patch.temperatureRangeC)}`];
    if ("stageStatuses" in patch) return [false, `built patch carries stageStatuses ${JSON.stringify(patch.stageStatuses)}`];
    const res = await call("RA-540e", "PATCH", projPath(projectId), patch);
    patched = res.status === 200;
    return [patched, `got ${res.status} — ${res.text}`];
  });

  let reread: Json | null = null;
  await leg("RA-540f", async () => {
    if (!patched || !calcResult) return prerequisite("RA-540e");
    reread = await ownerGet("RA-540f", projectId);
    if (!reread) return [false, "owner GET did not return 200 with a project"];
    const range = reread.temperatureRangeC;
    const source = reread.requirementsProvenance?.temperatureRangeC?.source;
    const stored = reread.ieee485Result?.requiredCellCapacity;
    const ok = isDeepStrictEqual(range, EXPECTED_RANGE) && source === SOURCE
      && stored === calcResult.requiredCellCapacity;
    return [ok, `temperatureRangeC ${JSON.stringify(range)}, provenance source ${JSON.stringify(source)}, `
      + `stored requiredCellCapacity ${JSON.stringify(stored)} vs ${calcResult.requiredCellCapacity}`];
  });

  let writeBack: WriteBackPrior | null = null;
  await leg("RA-540g", async () => {
    if (!reread || !calcResult || !form) return prerequisite("RA-540f");
    const hydrated = hydrateIEEE485FromProject(reread as ProjectContext, DEFAULTS);
    const restored = hydrated.savedResult?.requiredCellCapacity;
    const restoredOk = restored === calcResult.requiredCellCapacity;
    if (restoredOk) writeBack = { projectId, form, requiredCellCapacity: calcResult.requiredCellCapacity };
    return [restoredOk,
      `savedResult ${hydrated.savedResult ? "present" : "absent (shape guard rejected the stored JSON)"}, `
      + `requiredCellCapacity ${JSON.stringify(restored)} vs ${calcResult.requiredCellCapacity}`];
  });

  await runWriteBackLegs(writeBack);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-540 IEEE 485 round trip against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await run();
  }
  const total = passed + failures.length;
  console.log(`RA-540: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-540 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
