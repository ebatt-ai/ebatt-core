/**
 * EBATT-626 (ENCLRACK) §8.A legs RA-626e–f and the probe's shared design fixtures, split out of
 * verify-ebatt-626-enclrack.ts from the start (the ebatt-624-enclui-persist-legs.ts precedent, 300-line cap).
 * RA-626e: the "Separate open racks" choice persists through PATCH/GET /api/v1/projects/{id} (the Worker's strict
 * parse, local D1), restores "racks" into the form and redraws the same placements. RA-626f: an ENCLUI "separate"
 * save keeps its bytes (no `separateRacks` key); `separateRacks` with `separateEnclosures`, and `separateRacks: false`,
 * are refused 400 by the S1 schema (its exclusive refine and its `true` literal).
 *
 * Writes per run: 1 POST + 4 PATCHes as the shared E2E user to the probe's own project (never E2E_PROJECT_ID; two of
 * the PATCHes are the deliberate 400s, which the rate limiter counts), plus one generate run (RA-626e's redraw): one
 * anonymous `equipmentrack` and one `spatial` use. No retries on any mutating call. Without E2E_SESSION_COOKIE both
 * legs FAIL.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./probe-fetch";
import { generate, type Sink } from "./ebatt-608-generate-shim";
import { BLOCK, REQUIRED, VOLTS, separateForm, type Check, type ProbeForm } from "./ebatt-624-enclui-persist-legs";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../../src/lib/3d/cabinet-templates";
import {
  buildStudioSelection, samePlacements, studioSelectionFormFields,
} from "../../src/app/room-layout-3d/studio-selection";
import { INITIAL_EQUIPMENT_FORM } from "../../src/app/room-layout-3d/equipment-mode";
import type { AnonQuotaState } from "../../src/app/room-layout-3d/generate-paths/generate-context";
import type { FormState } from "../../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { CabinetRow } from "../../src/lib/cabinets/types";
import type { PowerComponentInput } from "../../src/lib/components/types";
import type { LayoutOptimizationResult } from "../../src/lib/spatial/types";

export { BLOCK, REQUIRED, VOLTS, type Check };

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const HTTP_BAD_REQUEST = 400;
const HTTP_TOO_MANY_REQUESTS = 429;

export const RACKS_PATH = "/api/v1/racks/optimize";
export const SPATIAL_PATH = "/api/v1/spatial/optimize";
/** The happy path's request order (D4 / DP-R4): unmetered sizing, then the metered pair. */
export const EXPECTED_RACK_CALLS: [string, number][] =
  [[RACKS_PATH, 200], ["/api/v1/equipment-racks/optimize", 200], [SPATIAL_PATH, 200]];

/** The design with "Separate open racks" chosen on `profileId`: the ENCLUI probe's design and block, 8 × 6 × 3 m. */
export function racksForm(profileId: string, rackFrameId = "", f: Partial<FormState> = {}): ProbeForm {
  const base = separateForm(profileId, "");
  return {
    ...base, rackFrameId, seismicRequirement: "", ...f,
    equipment: { ...base.equipment!, batteryEnclosure: "racks", enclosureCount: "" },
  };
}

/** A reopened studio before the selection restore: INITIAL_FORM's values (not imported: a React module). Copied
 *  from ebatt-624-enclui-persist-legs.ts (module-private there). */
const RESET = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "utility_standard", includeCharger: false,
  rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800", customCabinetDepth: "600", customCabinetHeight: "2000",
  customWallThickness: "3", customCompartments: "1", roomLength: "8", roomWidth: "6", roomHeight: "3", sectorPreset: "balanced",
  batteryWidth: "137", batteryDepth: "228", batteryHeight: "213", batteryCount: "8", batteryNominalVoltage: "2", batteryWeightKg: "",
  equipment: INITIAL_EQUIPMENT_FORM,
} as const;

/** What one generate run committed and captured, plus each request's path and parsed JSON body. */
export interface RackRun {
  sink: Sink; calls: [string, number][]; result: LayoutOptimizationResult | null; quotas: AnonQuotaState[];
  bodies: [string, unknown][];
}

/** One manual run of `form` with `rackFrames` as the open-frame catalogue. The shim's preview fetch calls whatever
 *  globalThis.fetch is when it starts, so a wrapper installed here sees each request body before it is sent. */
export async function rackRun(form: Partial<FormState>, rows: PowerComponentInput[], rackFrames: readonly CabinetRow[]): Promise<RackRun> {
  const run: Omit<RackRun, "sink" | "calls"> = { result: null, quotas: [], bodies: [] };
  const native = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let body: unknown = null;
    try { body = typeof init?.body === "string" ? JSON.parse(init.body) : null; } catch { body = init?.body ?? null; }
    run.bodies.push([new URL(String(input)).pathname, body]);
    return native(input, init);
  }) as typeof fetch;
  try {
    const [sink, calls] = await generate(form, "ra-626-probe", rows, DEFAULT_CLEARANCES, {
      rackFrames,
      setResult: (r) => { run.result = r; },
      setAnonQuota: (q) => { if (q) run.quotas.push(q); },
    });
    return { ...run, sink, calls };
  } finally {
    globalThis.fetch = native;
  }
}

interface ProjectEnvelope { result?: { project?: { id?: unknown; studioSelection?: unknown } } }
interface Reply { status: number; json: ProjectEnvelope | null; text: string }

/** One request as the shared E2E user; no retries. */
async function call(label: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-626 ${label}` });
  try {
    return { status: res.status, json: JSON.parse(res.text) as ProjectEnvelope, text: res.text.slice(0, 300) };
  } catch {
    return { status: res.status, json: null, text: res.text.slice(0, 300) }; // an HTML error page fails on its status
  }
}

/** "status <n> — <body>", naming a 429 so a shared-session collision reads as one. */
const got = (r: Reply): string =>
  `status ${r.status}${r.status === HTTP_TOO_MANY_REQUESTS ? " (rate limited: 30 writes/min per user)" : ""} — ${r.text}`;
const projPath = (id: string): string => `/api/v1/projects/${encodeURIComponent(id)}`;
const placementsOf = (r: RackRun): unknown => r.sink.patches[0]?.cabinetPlacements;

/** PATCH `sent` as the project's studioSelection, then the owner GET: [stored selection, checks]. */
async function persist(label: string, projectId: string, sent: unknown): Promise<[unknown, Check[]]> {
  const patch = await call(label, "PATCH", projPath(projectId), { studioSelection: sent });
  const back = await call(label, "GET", projPath(projectId));
  return [back.json?.result?.project?.studioSelection, [
    ["PATCH studioSelection → 200", patch.status === 200, got(patch)],
    ["owner GET → 200", back.status === 200, back.status === 200 ? "" : got(back)],
  ]];
}

/** `sel` with its stored battery block replaced by `{ ...block, ...over }` (hand-built, as no form produces it). */
function withBlock(sel: unknown, over: Record<string, unknown>): unknown {
  const s = sel as { equipment: { batteriesInCabinet: Record<string, unknown> } };
  return { ...s, equipment: { ...s.equipment, batteriesInCabinet: { ...s.equipment.batteriesInCabinet, ...over } } };
}

interface PersistState { projectId: string }

async function legE(rows: PowerComponentInput[], frames: readonly CabinetRow[], first: RackRun | null, st: PersistState): Promise<Check[]> {
  if (!first) return [["prerequisite (RA-626b's run)", false]];
  const sent = buildStudioSelection(racksForm("floor-24u-600"), DEFAULT_CLEARANCES);
  const create = await call("RA-626e", "POST", "/api/v1/projects", { name: "RA-626 enclrack persist" });
  const id = create.json?.result?.project?.id;
  st.projectId = typeof id === "string" ? id : "";
  if (create.status !== 201 || !st.projectId) return [["POST /api/v1/projects → 201 with an id", false, got(create)]];
  const [stored, checks] = await persist("RA-626e", st.projectId, sent);
  const r = studioSelectionFormFields(stored, { enclosed: [], rackFrames: frames.map((f) => f.id) });
  const redraw = await rackRun({ ...RESET, ...r }, rows, frames);
  const top = stored as { rackFrameId?: unknown; seismicRequirement?: unknown } | null;
  return [...checks,
    ["RA-626b's commit stored this selection", isDeepStrictEqual(first.sink.patches[0]?.studioSelection, sent),
      JSON.stringify(first.sink.patches[0]?.studioSelection)],
    ["GET deep-equals the sent selection, with separateRacks true and the top-level rackFrameId / seismicRequirement",
      isDeepStrictEqual(stored, sent) && sent?.equipment?.batteriesInCabinet?.separateRacks === true
        && top !== null && "rackFrameId" in top && "seismicRequirement" in top, JSON.stringify(stored)],
    ["restores batteryEnclosure \"racks\"", r.equipment?.batteryEnclosure === "racks", JSON.stringify(r.equipment)],
    ["redraw: calls [racks 200, equipment-racks 200, spatial 200], no error",
      isDeepStrictEqual(redraw.calls, EXPECTED_RACK_CALLS) && redraw.sink.errors.length === 0,
      `calls ${JSON.stringify(redraw.calls)}, errors ${JSON.stringify(redraw.sink.errors)}`],
    ["samePlacements(RA-626b, redraw)", samePlacements(placementsOf(first), placementsOf(redraw)),
      `${JSON.stringify(placementsOf(first))} vs ${JSON.stringify(placementsOf(redraw))}`],
  ];
}

async function legF(st: PersistState): Promise<Check[]> {
  if (!st.projectId) return [["prerequisite (RA-626e's project)", false]];
  const sep = buildStudioSelection(separateForm("floor-24u-600", "", true), DEFAULT_CLEARANCES);
  const [stored, checks] = await persist("RA-626f", st.projectId, sep);
  const racks = buildStudioSelection(racksForm("floor-24u-600"), DEFAULT_CLEARANCES);
  const both = await call("RA-626f", "PATCH", projPath(st.projectId),
    { studioSelection: withBlock(sep, { separateRacks: true }) });
  const no = await call("RA-626f", "PATCH", projPath(st.projectId),
    { studioSelection: withBlock(racks, { separateRacks: false }) });
  return [...checks,
    ["the ENCLUI separate GET is byte-equal to the sent selection, with no separateRacks key",
      sep !== null && JSON.stringify(stored) === JSON.stringify(sep) && !JSON.stringify(stored).includes("separateRacks"),
      JSON.stringify(stored)],
    ["separateEnclosures with separateRacks → 400", both.status === HTTP_BAD_REQUEST, got(both)],
    ["separateRacks: false → 400", no.status === HTTP_BAD_REQUEST, got(no)],
  ];
}

export interface PersistDeps {
  leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void>;
  rows: PowerComponentInput[];
  /** The live open-frame rows (RA-626a). */
  frames: readonly CabinetRow[];
  /** RA-626b's run (null when it failed). */
  firstRun: RackRun | null;
}

const TITLE_E = "a racks save persists through the Worker and local D1, restores \"racks\", and redraws the same placements";
const TITLE_F = "an ENCLUI separate save keeps its bytes; separateRacks with separateEnclosures, or false, is refused 400";

/** Runs RA-626e then RA-626f; each prints exactly one PASS/FAIL line through deps.leg. */
export async function runPersistLegs(d: PersistDeps): Promise<void> {
  if (!SESSION) {
    const none = async (): Promise<Check[]> =>
      [["E2E_SESSION_COOKIE set", false, "missing — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips"]];
    await d.leg("RA-626e", TITLE_E, none);
    await d.leg("RA-626f", TITLE_F, none);
    return;
  }
  const st: PersistState = { projectId: "" };
  await d.leg("RA-626e", TITLE_E, () => legE(d.rows, d.frames, d.firstRun, st));
  await d.leg("RA-626f", TITLE_F, () => legF(st));
}
