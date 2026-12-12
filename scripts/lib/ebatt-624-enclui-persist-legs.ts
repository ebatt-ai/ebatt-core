/**
 * EBATT-624 (ENCLUI) §8.A legs RA-624f–g and the probe's shared design fixtures, split out of
 * verify-ebatt-624-enclui.ts to keep it under 300 lines (the ebatt-1530-battery-persist-legs.ts precedent).
 * RA-624f: the separate choice and count persist through PATCH/GET /api/v1/projects/{id} (the Worker's strict
 * parse, local D1), restore into the form and redraw the same placements. RA-624g: an in-cabinet save keeps its
 * bytes, restores no enclosure key and redraws as a fresh run does.
 *
 * Writes per run: 1 POST + 2 PATCHes as the shared E2E user to the probe's own project (never E2E_PROJECT_ID),
 * plus three generate runs (RA-624f's redraw, RA-624g's fresh run and redraw): one anonymous `equipmentrack` and
 * one `spatial` use each. No retries on any mutating call. Without E2E_SESSION_COOKIE both legs FAIL.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./probe-fetch";
import { generate, type Sink } from "./ebatt-608-generate-shim";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { DEFAULT_CLEARANCES, type CabinetTemplate } from "../../src/lib/3d/cabinet-templates";
import {
  buildStudioSelection, samePlacements, studioSelectionFormFields, type StudioSelectionSource,
} from "../../src/app/room-layout-3d/studio-selection";
import { INITIAL_EQUIPMENT_FORM } from "../../src/app/room-layout-3d/equipment-mode";
import type { AnonQuotaState } from "../../src/app/room-layout-3d/generate-paths/generate-context";
import type { FormState } from "../../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { InCabinetBattery } from "../../src/lib/3d/battery-in-cabinet";
import type { PowerComponentInput } from "../../src/lib/components/types";
import type { LayoutOptimizationResult } from "../../src/lib/spatial/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const HTTP_TOO_MANY_REQUESTS = 429;

export type Check = [label: string, ok: boolean, detail?: string];
export const VOLTS = 48;
export const REQUIRED = 16;
/** The RA-606 block: 173 × 330 × 220 mm, 12 V, 30 kg. */
export const BLOCK: InCabinetBattery = { widthMm: 173, depthMm: 330, heightMm: 220, weightKg: 30 };
const BLOCK_FIELDS = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30", batteryNominalVoltage: "12",
} as const;
/** The template RoomLayout3DClient.tsx builds inline for Custom 600 × 600 × 1200, wall 3 (copied: R3-2). */
export const CUSTOM_600: CabinetTemplate = {
  name: "Custom (600×600×1200)", type: "floor_standing", width: 600, depth: 600, height: 1200, wall_thickness: 3, compartments: 1,
};
const CUSTOM_FIELDS = {
  cabinetMode: "custom", customCabinetWidth: "600", customCabinetDepth: "600", customCabinetHeight: "1200",
  customWallThickness: "3", customCompartments: "1",
} as const;
export const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
/** A loaded studio in equipment mode: INITIAL_FORM's values (not imported: a React module) in the 8 × 6 × 3 room. */
const BASE = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "utility_standard", includeCharger: false,
  rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800", customCabinetDepth: "600", customCabinetHeight: "2000",
  customWallThickness: "3", customCompartments: "1", roomLength: "8", roomWidth: "6", roomHeight: "3", sectorPreset: "balanced",
} as const;
/** DesignFormPanel.tsx INITIAL_FORM's battery fields: a reopened studio before the selection restore. */
const INITIAL_BATTERY_FIELDS = {
  batteryWidth: "137", batteryDepth: "228", batteryHeight: "213", batteryCount: "8", batteryNominalVoltage: "2", batteryWeightKg: "",
};
const RESET = { ...BASE, ...INITIAL_BATTERY_FIELDS, equipment: INITIAL_EQUIPMENT_FORM };
const NO_CATALOG = { enclosed: [], rackFrames: [] };

/** The fields a probe form carries: what buildStudioSelection, validation and the generate path read. */
export type ProbeForm = StudioSelectionSource & Pick<FormState, "roomLength" | "roomWidth" | "roomHeight" | "sectorPreset">;

/** The design with "Separate enclosed cabinets" chosen on `profileId`; `custom` selects Custom 600 as the cabinet. */
export function separateForm(profileId: string, count: string, custom = false): ProbeForm {
  return {
    ...BASE, ...BLOCK_FIELDS, batteryCount: String(REQUIRED), ...(custom ? CUSTOM_FIELDS : {}),
    equipment: {
      ...INITIAL_EQUIPMENT_FORM, profileId, batteriesInCabinet: true, batteryChemistry: "VRLA",
      batteryEnclosure: "separate", enclosureCount: count,
    },
  };
}
/** The RA-606 in-cabinet design (verify-ebatt-606-batteries-in-cabinet.ts): no batteryEnclosure key. */
const IN_CABINET: ProbeForm = {
  ...BASE, ...BLOCK_FIELDS, batteryCount: "4",
  equipment: { ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", batteriesInCabinet: true, batteryChemistry: "VRLA" },
};

/** What one generate run committed and captured. */
export interface SepRun { sink: Sink; calls: [string, number][]; result: LayoutOptimizationResult | null; quotas: AnonQuotaState[] }

/** One manual run of `form` with `template` as the cabinet-mode selection; captures setResult and setAnonQuota. */
export async function sepRun(
  form: Partial<FormState>, rows: PowerComponentInput[], template: () => CabinetTemplate | undefined,
): Promise<SepRun> {
  const run: Omit<SepRun, "sink" | "calls"> = { result: null, quotas: [] };
  const [sink, calls] = await generate(form, "ra-624-probe", rows, DEFAULT_CLEARANCES, {
    getSelectedCabinetTemplate: template,
    setResult: (r) => { run.result = r; },
    setAnonQuota: (q) => { if (q) run.quotas.push(q); },
  });
  return { ...run, sink, calls };
}

/** RoomLayout3DClient.tsx customCabinetTemplate (≈L538-549), copied: the client is not touched (R3-2). */
function customTemplate(f: Partial<FormState>): CabinetTemplate | undefined {
  const [w, d, h, wt] = [f.customCabinetWidth, f.customCabinetDepth, f.customCabinetHeight, f.customWallThickness]
    .map((v) => parseFloat(v ?? ""));
  if ([w, d, h, wt].some((v) => isNaN(v) || v <= 0)) return undefined;
  return {
    name: `Custom (${w}×${d}×${h})`, type: h >= 1000 ? "floor_standing" : "wall_mount",
    width: w, depth: d, height: h, wall_thickness: wt, compartments: parseInt(f.customCompartments ?? "", 10) || 1,
  };
}

interface ProjectEnvelope { result?: { project?: { id?: unknown; studioSelection?: unknown } } }
interface Reply { status: number; json: ProjectEnvelope | null; text: string }

/** One request as the shared E2E user; no retries. */
async function call(label: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-624 ${label}` });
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
const placementsOf = (r: SepRun): unknown => r.sink.patches[0]?.cabinetPlacements;
const runOk = (r: SepRun): boolean => isDeepStrictEqual(r.calls, EXPECTED_CALLS) && r.sink.errors.length === 0;
const runDetail = (r: SepRun): string => `calls ${JSON.stringify(r.calls)}, errors ${JSON.stringify(r.sink.errors)}`;

/** PATCH `sent` as the project's studioSelection, then the owner GET: [patch, stored selection, checks]. */
async function persist(label: string, projectId: string, sent: unknown): Promise<[unknown, Check[]]> {
  const patch = await call(label, "PATCH", projPath(projectId), { studioSelection: sent });
  const back = await call(label, "GET", projPath(projectId));
  return [back.json?.result?.project?.studioSelection, [
    ["PATCH studioSelection → 200", patch.status === 200, got(patch)],
    ["owner GET → 200", back.status === 200, back.status === 200 ? "" : got(back)],
  ]];
}

interface PersistState { projectId: string }

async function legF(rows: PowerComponentInput[], first: SepRun | null, st: PersistState): Promise<Check[]> {
  if (!first) return [["prerequisite (RA-624d's count \"\" run)", false]];
  const sent = buildStudioSelection(separateForm("floor-24u-600", "", true), DEFAULT_CLEARANCES);
  const create = await call("RA-624f", "POST", "/api/v1/projects", { name: "RA-624 enclui persist" });
  const id = create.json?.result?.project?.id;
  st.projectId = typeof id === "string" ? id : "";
  if (create.status !== 201 || !st.projectId) return [["POST /api/v1/projects → 201 with an id", false, got(create)]];
  const [stored, checks] = await persist("RA-624f", st.projectId, sent);
  const r = studioSelectionFormFields(stored, NO_CATALOG);
  const form = { ...RESET, ...r };
  const t = customTemplate(form);
  const redraw = await sepRun(form, rows, () => t);
  return [...checks,
    ["RA-624d's commit stored this selection", isDeepStrictEqual(first.sink.patches[0]?.studioSelection, sent),
      JSON.stringify(first.sink.patches[0]?.studioSelection)],
    ["GET deep-equals the sent selection, with separateEnclosures { count: null } and customCabinetMm",
      isDeepStrictEqual(stored, sent) && sent?.equipment?.batteriesInCabinet?.separateEnclosures?.count === null
        && sent.customCabinetMm !== null, JSON.stringify(stored)],
    ["restores \"separate\", count \"\", custom and the dims",
      r.equipment?.batteryEnclosure === "separate" && r.equipment.enclosureCount === "" && r.cabinetMode === "custom"
        && Object.entries(CUSTOM_FIELDS).every(([k, v]) => r[k as keyof FormState] === v), JSON.stringify(r)],
    ["the restored dims rebuild Custom 600", isDeepStrictEqual(t, CUSTOM_600), JSON.stringify(t)],
    ["redraw: calls [equipment-racks 200, spatial 200], no error", runOk(redraw), runDetail(redraw)],
    ["samePlacements(first run, redraw)", samePlacements(placementsOf(first), placementsOf(redraw)),
      `${JSON.stringify(placementsOf(first))} vs ${JSON.stringify(placementsOf(redraw))}`],
  ];
}

async function legG(rows: PowerComponentInput[], st: PersistState): Promise<Check[]> {
  if (!st.projectId) return [["prerequisite (RA-624f's project)", false]];
  const sent = buildStudioSelection(IN_CABINET, DEFAULT_CLEARANCES);
  const [stored, checks] = await persist("RA-624g", st.projectId, sent);
  const r = studioSelectionFormFields(stored, NO_CATALOG);
  // getSelectedCabinetTemplate is not read in-cabinet; the client always wires it.
  const fresh = await sepRun(IN_CABINET, rows, () => CUSTOM_600);
  const redraw = await sepRun({ ...RESET, ...r }, rows, () => CUSTOM_600);
  const a = fresh.sink.scenes.at(-1)?.equipmentRack?.batteriesInCabinet;
  const b = redraw.sink.scenes.at(-1)?.equipmentRack?.batteriesInCabinet;
  return [...checks,
    ["GET is byte-equal to the sent selection, with no separateEnclosures",
      sent !== null && JSON.stringify(stored) === JSON.stringify(sent) && !JSON.stringify(stored).includes("separateEnclosures"),
      JSON.stringify(stored)],
    ["the restored equipment is ticked and has no batteryEnclosure key",
      r.equipment?.batteriesInCabinet === true && !("batteryEnclosure" in r.equipment), JSON.stringify(r.equipment)],
    ["fresh run and redraw: calls [equipment-racks 200, spatial 200] each, no error", runOk(fresh) && runOk(redraw),
      `${runDetail(fresh)}; ${runDetail(redraw)}`],
    ["neither summary has `separate`; count and overflow equal",
      a !== undefined && b !== undefined && !("separate" in a) && !("separate" in b) && a.count === b.count && a.overflow === b.overflow,
      `fresh ${JSON.stringify(a && [a.count, a.overflow, a.separate])}, redraw ${JSON.stringify(b && [b.count, b.overflow, b.separate])}`],
    ["samePlacements(fresh, redraw)", samePlacements(placementsOf(fresh), placementsOf(redraw)),
      `${JSON.stringify(placementsOf(fresh))} vs ${JSON.stringify(placementsOf(redraw))}`],
  ];
}

export interface PersistDeps {
  leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void>;
  rows: PowerComponentInput[];
  /** RA-624d's count "" run (null when it failed). */
  firstRun: SepRun | null;
}

const TITLE_F = "a separate save persists through the Worker and local D1, restores, and redraws the same placements";
const TITLE_G = "an in-cabinet save keeps its bytes, restores no enclosure choice, and redraws as a fresh run";

/** Runs RA-624f then RA-624g; each prints exactly one PASS/FAIL line through deps.leg. */
export async function runPersistLegs(d: PersistDeps): Promise<void> {
  if (!SESSION) {
    const none = async (): Promise<Check[]> =>
      [["E2E_SESSION_COOKIE set", false, "missing — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips"]];
    await d.leg("RA-624f", TITLE_F, none);
    await d.leg("RA-624g", TITLE_G, none);
    return;
  }
  const st: PersistState = { projectId: "" };
  await d.leg("RA-624f", TITLE_F, () => legF(d.rows, d.firstRun, st));
  await d.leg("RA-624g", TITLE_G, () => legG(d.rows, st));
}
