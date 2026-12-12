/**
 * EBATT-816 §8.A Runtime Acceptance — the Design Studio states, in OD-5's words, when the battery
 * string's nominal voltage differs from the project's system voltage. Against a real Workers
 * preview (opennext build, workerd, local D1) started as CI starts it:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-studio-string-voltage
 *
 * Browser-free legs (CI):
 *   RA-4120a creates its OWN project (POST 201, never the shared E2E_PROJECT_ID), PATCHes it to
 *           systemVoltageV 125 with a 10-block 12 V snapshot (200), GET confirms the stored scalars,
 *           the real hydrateRoomLayout3DFromProject yields batteryCountHint 10 and
 *           batteryNominalVoltageV 12, and the real stringVoltageNotice yields the pinned OD-5
 *           sentence while the same call at 120 V is null (the comparison, not only the text).
 *   RA-4120b GET /design-studio?projectId=<the probe's project> is 200 and one walked served chunk
 *           carries the data-testid and both user-facing literals — the leg that fails if the line
 *           is reverted out of the deployed bundle.
 * Browser legs RA-4120B1/B2 (STRINGVOLT_BROWSER=1, Playwright Chromium) live in
 * scripts/lib/ebatt-816-browser-legs.ts and are Tester-run; without the variable this probe prints
 * one NOTE line and records nothing for them.
 *
 * NEVER SELF-SKIPS. A missing E2E_SESSION_COOKIE is a FAIL naming it (the 0300 seed supplies it).
 * ISOLATION. The probe creates and patches only its own project and does not delete it (no FK on
 * project_contexts.user_id; CI D1 is fresh), the EBATT-541 precedent.
 * FIXTURE. The defaults literal below mirrors the module-private HYDRATION_DEFAULTS
 * (src/app/room-layout-3d/use3DHydration.ts:29-47); it is copied, not imported, because exporting
 * it would add an undeclared third code file. Only the all-null battery defaults matter here: the
 * snapshot supplies the count and block voltage the leg asserts.
 * A FAIL prints statuses and scalar fields, never a response body.
 */
import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, reachableChunks } from "./lib/served-chunks";
import { stringVoltageNotice } from "../src/app/room-layout-3d/string-voltage-notice";
import {
  hydrateRoomLayout3DFromProject,
  type RoomLayout3DHydration,
} from "../src/lib/project-context/calculator-hydrate";
import type { ProjectContext } from "../src/lib/project-context/types";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runBrowserLegs } from "./lib/ebatt-816-browser-legs";

const LABEL = "EBATT-816";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECTS_PATH = "/api/v1/projects";

/** The exact OD-5 sentence for a 125 V project holding ten 12 V blocks (spec §4.1). */
const PINNED = "String: 10 × 12 V = 120 V nominal. Project system voltage: 125 V. Clearances are assessed at 120 V.";
const NEEDLE_TESTID = "string-voltage-notice";
const NEEDLE_PROJECT = "Project system voltage: ";
const NEEDLE_CLEARANCES = "Clearances are assessed at ";
const STORED_VOLTAGE = 125;
const STRING_VOLTAGE = 120;

/** Every key is required by selectedBatterySchema / batterySnapshotSchema (`.strict()`). */
const SELECTED_BATTERY = {
  batteryId: null,
  userBatteryId: null,
  quantity: 10,
  seriesGroups: null,
  parallelGroups: null,
  snapshot: {
    batteryId: "ra-816-block",
    model: "RA-816 block",
    manufacturer: "RA-816",
    chemistry: "VRLA",
    blockVoltageV: 12,
    cellCount: 6,
    capacityAh: 100,
    dimensionsMm: { lengthMm: 330, widthMm: 173, heightMm: 220 },
    weightKg: 31.5,
    capturedAt: "2026-11-25T00:00:00Z",
  },
};

/** Copy of HYDRATION_DEFAULTS (use3DHydration.ts:29-47) — see the module docblock. */
const DEFAULTS: RoomLayout3DHydration = {
  roomLengthM: null,
  roomWidthM: null,
  roomHeightM: null,
  batteryId: null,
  cabinetPlacements: [],
  terminalClearanceMm: 180,
  layoutArtifacts: {},
  batteryCountHint: null,
  batteryWidthMm: null,
  batteryDepthMm: null,
  batteryHeightMm: null,
  batteryNominalVoltageV: null,
  batteryModel: null,
  batteryManufacturer: null,
  batteryChemistry: null,
  batteryCapacityAh: null,
  batteryWeightKg: null,
};

type Json = Record<string, unknown>;

interface Res {
  status: number;
  json: Json | null;
  text: string;
}

const projectPath = (id: string): string => `${PROJECTS_PATH}/${encodeURIComponent(id)}`;

/** One authenticated request; the buffered text is kept for the page walk, never printed. */
async function call(method: string, path: string, body?: unknown): Promise<Res> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (SESSION) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
  const r = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `${LABEL} ${method} ${path}` },
  );
  let json: Json | null = null;
  try {
    const parsed: unknown = JSON.parse(r.text);
    json = parsed !== null && typeof parsed === "object" ? (parsed as Json) : null;
  } catch {
    // A non-JSON body is a FAIL on the status/shape the leg prints, never a dump.
    json = null;
  }
  return { status: r.status, json, text: r.text };
}

/** `result.project` of an envelope, or null. */
function projectOf(res: Res): Json | null {
  const result = res.json?.result;
  if (result === null || typeof result !== "object") return null;
  const project = (result as Json).project;
  return project !== null && typeof project === "object" ? (project as Json) : null;
}

/** RA-4120a: create, patch, read back, hydrate and compare with the real helper. */
async function storedProjectLeg(): Promise<{ verdict: LegVerdict; projectId: string }> {
  const created = await call("POST", PROJECTS_PATH, { name: "RA-816 string voltage" });
  const createdProject = projectOf(created);
  const projectId = typeof createdProject?.id === "string" ? createdProject.id : "";
  if (created.status !== 201 || !projectId) {
    return { verdict: `POST ${PROJECTS_PATH}: HTTP ${created.status}, id ${projectId ? "present" : "absent"} (expected 201)`, projectId };
  }
  const patched = await call("PATCH", projectPath(projectId), {
    systemVoltageV: STORED_VOLTAGE,
    selectedBattery: SELECTED_BATTERY,
  });
  if (patched.status !== 200) {
    return { verdict: `PATCH ${projectPath(projectId)}: HTTP ${patched.status} (expected 200; 429 is the shared-write limit)`, projectId };
  }
  const read = await call("GET", projectPath(projectId));
  const stored = projectOf(read);
  if (read.status !== 200 || stored === null) {
    return { verdict: `GET ${projectPath(projectId)}: HTTP ${read.status}, project ${stored ? "present" : "absent"} (expected 200)`, projectId };
  }
  const selected = stored.selectedBattery as Json | null;
  const snapshot = selected?.snapshot as Json | null;
  const storedOk = stored.systemVoltageV === STORED_VOLTAGE
    && selected?.quantity === 10
    && snapshot?.blockVoltageV === 12
    && snapshot?.cellCount === 6;
  if (!storedOk) {
    return {
      verdict: `GET stored systemVoltageV=${String(stored.systemVoltageV)}, quantity=${String(selected?.quantity)}, blockVoltageV=${String(snapshot?.blockVoltageV)} (expected 125, 10, 12)`,
      projectId,
    };
  }
  const h = hydrateRoomLayout3DFromProject(stored as unknown as ProjectContext, DEFAULTS);
  const count = h.batteryCountHint === null ? "" : String(h.batteryCountHint);
  const block = h.batteryNominalVoltageV === null ? "" : String(h.batteryNominalVoltageV);
  const hydrated = h.batteryCountHint === 10 && h.batteryNominalVoltageV === 12;
  const notice = hydrated ? stringVoltageNotice(count, block, STORED_VOLTAGE) : null;
  const equalIsNull = hydrated ? stringVoltageNotice(count, block, STRING_VOLTAGE) === null : false;
  const ok = hydrated && notice === PINNED && equalIsNull;
  return {
    verdict: ok
      ? null
      : `hydrated count=${count} block=${block}, sentence ${notice === PINNED ? "matches" : "differs"}, 120 V call ${equalIsNull ? "null" : "not null"} (expected 10, 12, matches, null)`,
    projectId,
  };
}

/** RA-4120b: the served Studio page and one chunk carrying the test id and both literals. */
async function servedBundleLeg(projectId: string): Promise<LegVerdict> {
  const path = `/design-studio?projectId=${encodeURIComponent(projectId)}`;
  const page = await call("GET", path);
  if (page.status !== 200) return `GET ${path}: HTTP ${page.status} (expected 200)`;
  const walk = await reachableChunks(BASE_URL, page.text, { label: LABEL });
  if (walk.capped) return `chunk walk from ${path} hit the cap at ${walk.bodies.size} chunks`;
  const testid = new Set(chunksContaining(walk.bodies, NEEDLE_TESTID));
  const project = new Set(chunksContaining(walk.bodies, NEEDLE_PROJECT));
  const clearances = new Set(chunksContaining(walk.bodies, NEEDLE_CLEARANCES));
  const all = [...testid].filter((chunk) => project.has(chunk) && clearances.has(chunk));
  if (all.length === 0) {
    return `0 of ${walk.bodies.size} walked chunks carry all three needles (${testid.size} test id, ${project.size} project literal, ${clearances.size} clearance literal; ${walk.failed.size} non-200)`;
  }
  console.log(`NOTE  ${all.length} of ${walk.bodies.size} walked chunks carry all three needles`);
  return null;
}

async function runLegs(probe: Probe): Promise<void> {
  let projectId = "";
  await probe.leg("4120a", async () => {
    const result = await storedProjectLeg();
    projectId = result.projectId;
    return result.verdict;
  });
  await probe.leg("4120b", async () => (projectId ? servedBundleLeg(projectId) : "no project (4120a failed)"));
  if (process.env.STRINGVOLT_BROWSER === "1") {
    await runBrowserLegs(probe, { baseUrl: BASE_URL, session: SESSION, projectId, exact: PINNED });
  } else {
    console.log("NOTE  RA-4120B1/B2 skipped: set STRINGVOLT_BROWSER=1 (Playwright Chromium) to run them");
  }
}

async function main(): Promise<void> {
  const probe = createProbe(LABEL);
  console.log(`${LABEL} §8.A string-voltage notice probe against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    probe.fail("4120a", detail);
    probe.fail("4120b", detail);
  } else {
    await runLegs(probe);
  }
  probe.finish();
}

if (process.argv[1] && /verify-ebatt-studio-string-voltage(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-4120 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
