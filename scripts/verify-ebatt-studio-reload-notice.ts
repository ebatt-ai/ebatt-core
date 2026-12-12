/**
 * EBATT-817 §8.A Runtime Acceptance — after a reload the Studio says why it did not redraw, and the DXF
 * button reports a failed export. Against a real Workers preview (opennext build, workerd, local D1) started
 * as CI starts it:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-studio-reload-notice
 *
 * Browser-free legs (CI):
 *   RA-4130a creates its OWN project (POST 201, never the shared E2E_PROJECT_ID), PATCHes it to a DC-mode
 *           studioSelection plus one cabinet placement (200), GET confirms the stored selection and
 *           placement, the real dcSendFromProject is null (so the client's savedDcLayout holds), and the
 *           real redrawDecision returns dc_saved with SAVED_DC_NOTICE while the same call with no reason
 *           returns run:true — the gate is asserted, not only the sentence.
 *   RA-4130b GET /design-studio?projectId=<the probe's project> is 200 and one walked served chunk carries
 *           the notice test id AND the invalid-inputs sentence, and at least one carries the DXF error
 *           message — the legs that fail if §4.1/§4.2/§4.3 is reverted out of the deployed bundle.
 * Browser legs RA-4130B1/B2 (RELOAD_BROWSER=1, Playwright Chromium) live in
 * scripts/lib/ebatt-817-browser-legs.ts and are Tester-run; without the variable this probe prints one NOTE
 * line and records nothing for them.
 *
 * NEVER SELF-SKIPS. A missing E2E_SESSION_COOKIE is a FAIL naming it (the 0300 seed supplies it).
 * NO seed(): the probe creates and patches only its own project over HTTP and does not delete it (no FK on
 * project_contexts.user_id; CI D1 is fresh), the EBATT-816 precedent. So the pre-handoff "run the new
 * probe's seed() against local D1" rule is not applicable.
 * A FAIL prints statuses and scalar fields, never a response body.
 */
import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, reachableChunks } from "./lib/served-chunks";
import { redrawDecision, SAVED_DC_NOTICE } from "../src/app/room-layout-3d/redraw-notice";
import { dcSendFromProject, type DcSendProjectSlice } from "../src/lib/dc-systems/send-to-studio";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runBrowserLegs } from "./lib/ebatt-817-browser-legs";

const LABEL = "EBATT-817";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const PROJECTS_PATH = "/api/v1/projects";

/** Every key studioSelectionSchema.strict() requires for a DC-mode selection (schemas.ts:194-219). */
const STUDIO_SELECTION_DC = {
  designMode: "dc",
  cabinetMode: "library",
  cabinetId: "ra-817-cabinet",
  clearancePreset: "telecom_indoor",
  clearancesMm: { aboveTerminals: 180, rear: 100, side: 100, betweenBlocks: 0, shelfThickness: 0 },
  customCabinetMm: null,
  includeCharger: false,
  rackFrameId: null,
  seismicRequirement: null,
};
const PLACEMENT = { rackId: "R1", x: 1.2, y: 2.5, z: 0, rotation: 0 };

const NEEDLE_TESTID = "restore-blocked-notice";
/** Unique to INVALID_INPUTS_NOTICE: one source literal carries the whole phrase (4130b). */
const NEEDLE_INVALID_INPUTS = "do not pass its checks";
const NEEDLE_DXF_ERROR = "DXF export failed";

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

/** The amended decision call (A1/A2 fields included): savedDcLayout is the only reason. */
function dcSavedDecision(): ReturnType<typeof redrawDecision> {
  return redrawDecision({
    savedDcLayout: true,
    dcHeld: false,
    batteryHandoff: false,
    workflow: false,
    alreadyDrawn: false,
    inputsChecked: false,
    inputsValid: false,
    equipmentNotice: null,
  });
}

/** The same call with no reason and a passing validator: the redraw still runs. */
function runDecision(): ReturnType<typeof redrawDecision> {
  return redrawDecision({
    savedDcLayout: false,
    dcHeld: false,
    batteryHandoff: false,
    workflow: false,
    alreadyDrawn: false,
    inputsChecked: true,
    inputsValid: true,
    equipmentNotice: null,
  });
}

/** RA-4130a: create, patch to the DC-saved state, read it back and compare with the real helpers. */
async function storedProjectLeg(): Promise<{ verdict: LegVerdict; projectId: string }> {
  const created = await call("POST", PROJECTS_PATH, { name: "RA-817 reload notice" });
  const createdProject = projectOf(created);
  const projectId = typeof createdProject?.id === "string" ? createdProject.id : "";
  if (created.status !== 201 || !projectId) {
    return { verdict: `POST ${PROJECTS_PATH}: HTTP ${created.status}, id ${projectId ? "present" : "absent"} (expected 201)`, projectId };
  }
  const patched = await call("PATCH", projectPath(projectId), {
    studioSelection: STUDIO_SELECTION_DC,
    cabinetPlacements: [PLACEMENT],
  });
  if (patched.status !== 200) {
    return { verdict: `PATCH ${projectPath(projectId)}: HTTP ${patched.status} (expected 200; 429 is the shared-write limit)`, projectId };
  }
  const read = await call("GET", projectPath(projectId));
  const stored = projectOf(read);
  if (read.status !== 200 || stored === null) {
    return { verdict: `GET ${projectPath(projectId)}: HTTP ${read.status}, project ${stored ? "present" : "absent"} (expected 200)`, projectId };
  }
  const selection = stored.studioSelection as Json | null;
  const placements = Array.isArray(stored.cabinetPlacements) ? stored.cabinetPlacements.length : -1;
  const storedOk = selection?.designMode === "dc" && placements === 1;
  if (!storedOk) {
    return {
      verdict: `GET stored designMode=${String(selection?.designMode)}, cabinetPlacements=${String(placements)} (expected dc, 1)`,
      projectId,
    };
  }
  const held = dcSendFromProject(stored as unknown as DcSendProjectSlice);
  if (held !== null) {
    return { verdict: `real dcSendFromProject returned a held system for a project with no dcOrigin (expected null)`, projectId };
  }
  const dc = dcSavedDecision();
  const dcOk = dc.run === false && dc.reason === "dc_saved" && dc.notice === SAVED_DC_NOTICE;
  const run = runDecision();
  const runOk = run.run === true && run.reason === "run" && run.notice === null;
  return {
    verdict: dcOk && runOk
      ? null
      : `redrawDecision dc_saved=${dcOk} (reason ${dc.reason}), run=${runOk} (reason ${run.reason}) (expected both)`,
    projectId,
  };
}

/** RA-4130b: the served Studio page and one chunk carrying the test id and both literals. */
async function servedBundleLeg(projectId: string): Promise<LegVerdict> {
  const path = `/design-studio?projectId=${encodeURIComponent(projectId)}`;
  const page = await call("GET", path);
  if (page.status !== 200) return `GET ${path}: HTTP ${page.status} (expected 200)`;
  const walk = await reachableChunks(BASE_URL, page.text, { label: LABEL });
  if (walk.capped) return `chunk walk from ${path} hit the cap at ${walk.bodies.size} chunks`;
  const testids = new Set(chunksContaining(walk.bodies, NEEDLE_TESTID));
  const invalid = new Set(chunksContaining(walk.bodies, NEEDLE_INVALID_INPUTS));
  const dxf = new Set(chunksContaining(walk.bodies, NEEDLE_DXF_ERROR));
  const both = [...testids].filter((chunk) => invalid.has(chunk));
  if (both.length === 0) {
    return `0 of ${walk.bodies.size} walked chunks carry both the test id and the invalid-inputs sentence (${testids.size} test id, ${invalid.size} sentence, ${dxf.size} DXF message; ${walk.failed.size} non-200)`;
  }
  if (dxf.size === 0) {
    return `0 of ${walk.bodies.size} walked chunks carry the DXF error message (${testids.size} test id, ${invalid.size} sentence; ${walk.failed.size} non-200)`;
  }
  console.log(`NOTE  ${both.length} chunk(s) carry the notice needles; ${dxf.size} carry the DXF message of ${walk.bodies.size} walked`);
  return null;
}

async function runLegs(probe: Probe): Promise<void> {
  let projectId = "";
  await probe.leg("4130a", async () => {
    const result = await storedProjectLeg();
    projectId = result.projectId;
    return result.verdict;
  });
  await probe.leg("4130b", async () => (projectId ? servedBundleLeg(projectId) : "no project (4130a failed)"));
  if (process.env.RELOAD_BROWSER === "1") {
    await runBrowserLegs(probe, { baseUrl: BASE_URL, session: SESSION, projectId, savedDcNotice: SAVED_DC_NOTICE });
  } else {
    console.log("NOTE  RA-4130B1/B2 skipped: set RELOAD_BROWSER=1 (Playwright Chromium) to run them");
  }
}

async function main(): Promise<void> {
  const probe = createProbe(LABEL);
  console.log(`${LABEL} §8.A reload-notice probe against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    probe.fail("4130a", detail);
    probe.fail("4130b", detail);
  } else {
    await runLegs(probe);
  }
  probe.finish();
}

if (process.argv[1] && /verify-ebatt-studio-reload-notice(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-4130 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
