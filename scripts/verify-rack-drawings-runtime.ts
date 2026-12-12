/**
 * EBATT-302 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * First end-to-end proof of the rack-mode drawings chain on a real Workers
 * runtime: rack-body prepare → E-01 "Rack Elevations" geometry + review note
 * (A), S-02 rack BOM rows + frame-inclusive floor loading (B), cabinet mode
 * unchanged with a rack-distinct inputsHash (C), prepare determinism (D), and
 * the 401/400 contract paths never degrading to 500 (E/F/G — the
 * drawings-500/#304 class). EBATT-441 Sprint 7 adds leg H: the ADR-019
 * voltage rows on the S-02 electrical schedule, including the 2-dp rounding
 * guard at the edge. This script's Node fetch sends NO Origin header,
 * so it is immune to the wrangler-route Host/Origin simulation that 403s
 * in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46; the wrangler.jsonc
 * `routes` binding makes `wrangler dev` present Host/Origin as `http://ebatt.ai`,
 * defeating the `http://localhost:` escape hatch — `npm run preview:local`
 * avoids it for browser-driven runs; see scripts/verify-design-studio-runtime.ts
 * header). auth-middleware.ts explicitly allows Origin-free requests.
 *
 * Prereqs:
 *   # DB name read from wrangler.jsonc's d1_databases binding (was documented as
 *   # `ebatt-users-v4`; the live/current name is v6 — EBATT-441 Sprint 7).
 *   npx wrangler d1 migrations apply ebatt-users-v6 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts        # seeds FIXTURE session + project
 *   npm run preview                                   # real Workers runtime
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-rack-drawings-runtime.ts
 *     (read the actual "Ready on" port from the preview output — this
 *      lineage has been observed binding 8787 as well as 8788)
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending
 * status + body slice).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PREPARE_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings/prepare`;
const SAVE_PATH = `/api/v1/projects/${FIXTURE.projectId}/drawings`;
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

// ---------------------------------------------------------------------------
// Fixtures — all inline per the probe convention (no src/ imports; constants
// duplicated deliberately).
// ---------------------------------------------------------------------------

/** Self-contained BatterySystemSchema literal — values hand-copied from
 *  src/lib/3d/fixtures/optimal.ts (~65 required leaf fields, no
 *  defaults, so every field is spelled out). */
const SYSTEM_DATA = {
  project: {
    name: "3D Workable State",
    description:
      "Optimal arrangement of 4 x ST-1255 in 600 x 600 x 400 (W, H, D) mm Wall Mount Cabinet",
    version: 1, created: "2024-10-06 10:12:15", edited: "2024-10-07 14:12:28",
  },
  cabinet: {
    cabinet_type: "WM664IP21 - Wall-mount Cabinet: 400W x 400D x 400H",
    depth: 400, width: 600, height: 600, wall_thickness: 0,
    lowest_shelf_height: 0, inner_width: 0, inner_depth: 0, inner_height: 0,
  },
  charger_cabinet: {
    charger_cabinet_has_blocks: false, charger_cabinet_max_battery_shelves: 0,
    charger_cabinet_actual_battery_shelves: 2, battery_cabinet_shelves: 2,
  },
  battery: { name: "ST-1255", depth: 228, width: 137, height: 213 },
  clearances: {
    rear: 25, side: 25, above_terminals: 85, between_blocks: 5,
    shelf_thickness: 35, between_cabinets: 0,
  },
  layout: {
    max_num_blocks_depth: 1, max_num_blocks_width: 4,
    max_shelves_per_compartment: 2, max_blocks_per_shelf: 4,
    max_blocks_per_compartment: 8, compartments_per_cabinet: 1,
    available_depth_per_shelf: 375, available_width_per_shelf: 550,
    selected_num_blocks_depth: 1, selected_num_blocks_width: 2,
    selected_shelves_per_compartment: 2, remaining_depth_per_shelf: 147,
    remaining_width_per_shelf: 276, blocks_per_cabinet: 4,
    shelves_required: 2, shelves_containing_blocks: 2, balance_of_shelves: 0,
    total_blocks_in_all_cabinets: 4, num_additional_cabinets: 1,
    total_cabinets: 1, all_cabinets_depth: 400, all_cabinets_width: 600,
    all_cabinets_height: 600, total_blocks_in_system: 4,
    total_blocks_in_system_if_equal_arrangement: 4, balance_of_blocks: 0,
    total_system_depth: 400, total_system_width: 600, total_system_height: 600,
    total_system_width_with_gaps: 0, shelf_spacing: 0,
    max_allowable_shelf_height: 0, first_battery_position_width: 0,
    first_battery_position_height: 0, battery_height_spacing: 0,
    first_battery_position_depth: 0, max_battery_position_width: 0,
    battery_width_spacing: 0,
  },
  rendering: {
    cabinet_x_offset: 0, cabinet_y_offset: 0, cabinet_z_offset: 0, start_x: 0,
    shelf_color: "", shelf_error_color: "", battery_color: "", battery_error_color: "",
  },
} as const;

/** Room/electrical/date — mirror the Sprint-5 route-test PAYLOAD literals. */
const ROOM = {
  roomLengthM: 10, roomWidthM: 6,
  cabinets: [{ rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
  ports: [],
} as const;
const ELECTRICAL = { systemVoltageV: 480 } as const;
const ISSUE_DATE = "2026-06-13";

/** The J1 rack literal — copied verbatim from RACK_FIXTURE in
 *  src/app/api/v1/projects/[id]/drawings/prepare/__tests__/route.test.ts. */
const RACK = {
  frameName: "RK-3T",
  frameWidthMm: 1900, frameHeightMm: 1600, frameDepthMm: 600,
  tierCount: 3, tierSpacingMm: 350,
  tierDeckElevationsMm: [100, 450, 800],
  tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4],
  unitsAlongLength: 8,
  batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2,
  seismicRating: "UBC Zone 4",
  frameWeightKg: 85,
  floorLoadingKgM2: 640,
  reviewStatus: "unreviewed",
} as const;

const RACK_BODY = {
  systemData: SYSTEM_DATA, room: ROOM, electrical: ELECTRICAL,
  issueDate: ISSUE_DATE, rack: RACK,
} as const;
/** Same inputs minus `rack` — the omit-never-null cabinet leg (spec §4.6). */
const CABINET_BODY = {
  systemData: SYSTEM_DATA, room: ROOM, electrical: ELECTRICAL,
  issueDate: ISSUE_DATE,
} as const;

// ---------------------------------------------------------------------------
// Probe plumbing (verify-rack-optimize-runtime.ts conventions).
// ---------------------------------------------------------------------------

interface ViewProbe { polylines?: unknown[]; rects?: unknown[] }
interface SheetProbe {
  title?: unknown;
  notes?: unknown;
  views?: ViewProbe[];
  bom?: { cells?: unknown }[];
  /** S-02 electrical-characteristics schedule (label, value) — EBATT-441 leg H. */
  electrical?: { cells?: unknown }[];
}

interface ProbeResponse {
  status: number;
  body: unknown;
}

async function postJson(
  path: string,
  payload: unknown,
  cookie?: string,
): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(payload),
  });
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body };
}

/** Multipart POST via Node's global FormData (Node ≥18) — fetch sets the
 *  boundary; no content-type header must be supplied by hand. */
async function postMultipart(
  path: string,
  fields: Record<string, string>,
  cookie: string,
): Promise<ProbeResponse> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { cookie },
    body: fd,
  });
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* handled by the assertion */
  }
  return { status: res.status, body };
}

function sheetsOf(body: unknown, docType: string): SheetProbe[] {
  const groups = (body as { result?: { sheetsByType?: Record<string, unknown> } })
    ?.result?.sheetsByType?.[docType];
  return Array.isArray(groups) ? (groups as SheetProbe[]) : [];
}

function hashOf(body: unknown): unknown {
  return (body as { result?: { inputsHash?: unknown } })?.result?.inputsHash;
}

function errorOf(body: unknown): { type?: unknown; message?: unknown } {
  return (body as { error?: { type?: unknown; message?: unknown } })?.error ?? {};
}

function notesOf(sheet: SheetProbe | undefined): string[] {
  return Array.isArray(sheet?.notes)
    ? (sheet.notes as unknown[]).filter((n): n is string => typeof n === "string")
    : [];
}

/** Value cell of the S-02 electrical row carrying `label` (EBATT-441 leg H). */
function electricalValueOf(sheet: SheetProbe | undefined, label: string): string | undefined {
  const rows = Array.isArray(sheet?.electrical) ? sheet.electrical : [];
  for (const r of rows) {
    const cells = Array.isArray(r?.cells) ? (r.cells as unknown[]) : [];
    if (cells[0] === label) return typeof cells[1] === "string" ? cells[1] : undefined;
  }
  return undefined;
}

function bomCellsOf(sheet: SheetProbe | undefined): string[] {
  const rows = Array.isArray(sheet?.bom) ? sheet.bom : [];
  return rows.flatMap((r) =>
    Array.isArray(r?.cells)
      ? (r.cells as unknown[]).filter((c): c is string => typeof c === "string")
      : [],
  );
}

const is2xx = (status: number): boolean => status >= 200 && status < 300;

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-302 rack-drawings runtime acceptance against ${BASE_URL}`);

  // A: rack-body prepare → 2xx; E-01 titled for racks, front view carries the
  // rack geometry (≥3 tier-deck polylines, ≥22 rects = 2 posts + 20 batteries
  // per the S3 golden pins), and the unreviewed-catalog liability note prints.
  const rackRes = await postJson(PREPARE_PATH, RACK_BODY, COOKIE);
  const e01 = sheetsOf(rackRes.body, "ELEVATION_2D")[0];
  const front = e01?.views?.[0];
  const frontPolys = Array.isArray(front?.polylines) ? front.polylines.length : 0;
  const frontRects = Array.isArray(front?.rects) ? front.rects.length : 0;
  check(
    "A: rack body → 2xx, 'Rack Elevations — Front & Side', ≥3 deck polylines, ≥22 rects, review note",
    is2xx(rackRes.status) &&
      e01?.title === "Rack Elevations — Front & Side" &&
      frontPolys >= 3 &&
      frontRects >= 22 &&
      notesOf(e01).some((n) => n.startsWith("Rack catalog data review status:")),
    `${slice(rackRes)}; title=${String(e01?.title)}; polylines=${frontPolys}; rects=${frontRects}; notes=${JSON.stringify(notesOf(e01))}`,
  );

  // B: same response — S-02 (FLOOR[1]) BOM carries the R1 frame row, the R2
  // seismic-kit row, and the frame-inclusive floor-loading override.
  const s02 = sheetsOf(rackRes.body, "FLOOR")[1];
  const cells = bomCellsOf(s02);
  check(
    "B: S-02 BOM has R1 'open-frame rack, 3-tier', R2 'Seismic anchor kit', and '640 kg/m²'",
    cells.some((c) => /open-frame rack, 3-tier/.test(c)) &&
      cells.some((c) => /Seismic anchor kit/.test(c)) &&
      cells.includes("640 kg/m²"),
    `cells=${JSON.stringify(cells).slice(0, 400)}`,
  );

  // C: cabinet body (rack omitted) → 2xx, cabinet title, and an inputsHash
  // distinct from the rack body's — the §4.6 hash divergence, live.
  const cabRes = await postJson(PREPARE_PATH, CABINET_BODY, COOKIE);
  const cabE01 = sheetsOf(cabRes.body, "ELEVATION_2D")[0];
  check(
    "C: cabinet body → 2xx, 'Cabinet Elevations — Front & Side', rack-distinct inputsHash",
    is2xx(cabRes.status) &&
      cabE01?.title === "Cabinet Elevations — Front & Side" &&
      typeof hashOf(cabRes.body) === "string" &&
      hashOf(cabRes.body) !== hashOf(rackRes.body),
    `${slice(cabRes)}; cabHash=${String(hashOf(cabRes.body))}; rackHash=${String(hashOf(rackRes.body))}`,
  );

  // D: prepare is deterministic and side-effect-free — the identical rack body
  // POSTed again yields the identical inputsHash.
  const rackRes2 = await postJson(PREPARE_PATH, RACK_BODY, COOKIE);
  check(
    "D: identical rack body twice → identical inputsHash",
    is2xx(rackRes2.status) &&
      typeof hashOf(rackRes.body) === "string" &&
      String(hashOf(rackRes.body)).length > 0 &&
      hashOf(rackRes2.body) === hashOf(rackRes.body),
    `first=${String(hashOf(rackRes.body))}; second=${String(hashOf(rackRes2.body))} (${rackRes2.status})`,
  );

  // E: auth gate — rack body, NO cookie → 401 authentication_error, never 500.
  const unauth = await postJson(PREPARE_PATH, RACK_BODY);
  check(
    "E: no cookie → 401 authentication_error (never a 500)",
    unauth.status === 401 && errorOf(unauth.body).type === "authentication_error",
    slice(unauth),
  );

  // F: save route — multipart with a rack-bearing composeInput and NO pdf
  // parts → 400 'Missing pdf_FLOOR'. Proves the route Zod-parses the rack
  // field, reconstructs, and hashes on the real Workers runtime without
  // 500ing (the missing-part check runs strictly AFTER reconstruct + hash).
  const save = await postMultipart(
    SAVE_PATH,
    { composeInput: JSON.stringify(RACK_BODY) },
    COOKIE,
  );
  const saveErr = errorOf(save.body);
  check(
    "F: multipart save, rack composeInput, no pdf parts → 400 'Missing pdf_FLOOR' (never a 500)",
    save.status === 400 &&
      saveErr.type === "validation_error" &&
      typeof saveErr.message === "string" &&
      saveErr.message.includes("Missing pdf_FLOOR"),
    slice(save),
  );

  // G: validation gate — malformed rack (tierCount: 0) → 400 validation_error,
  // never a 500.
  const malformed = await postJson(
    PREPARE_PATH,
    { ...RACK_BODY, rack: { ...RACK, tierCount: 0 } },
    COOKIE,
  );
  check(
    "G: rack.tierCount 0 → 400 validation_error (never a 500)",
    malformed.status === 400 && errorOf(malformed.body).type === "validation_error",
    slice(malformed),
  );

  // H (EBATT-441 Sprint 7 §8.A): the ADR-019 voltage rows render on a real
  // Workers runtime. `electrical.voltageWindow` is a REQUEST field the probe
  // controls directly, so this needs no D1 seeding of ieee485Result — the probe
  // stands in for the client narrowing. Asserts the 2-dp rounding AT THE EDGE
  // (23 × 2.4 === 55.199999999999996 raw), which no unit test can reach, and
  // that an absent key leaves both rows byte-identical to today's output.
  const vwRes = await postJson(
    PREPARE_PATH,
    {
      ...CABINET_BODY,
      electrical: { ...ELECTRICAL, voltageWindow: { eodvVpc: 1.85, equalizeVpc: 2.4, cells: 23 } },
    },
    COOKIE,
  );
  const vwS02 = sheetsOf(vwRes.body, "FLOOR")[1];
  const perCell = electricalValueOf(vwS02, "Float / equalize / EODV (per cell)");
  const perString = electricalValueOf(vwS02, "Float / equalize / EODV (per string)") ?? "";
  // Leg C's cabRes is the identical body MINUS voltageWindow — the no-regression half.
  const baseS02 = sheetsOf(cabRes.body, "FLOOR")[1];
  const basePerCell = electricalValueOf(baseS02, "Float / equalize / EODV (per cell)");
  const basePerString = electricalValueOf(baseS02, "Float / equalize / EODV (per string)");
  check(
    "H: electrical.voltageWindow → 2xx, S-02 prints 'by vendor / 2.4 / 1.85 V/cell' + a 2-dp per-string figure; absent key → both rows 'by vendor'",
    is2xx(vwRes.status) &&
      perCell === "by vendor / 2.4 / 1.85 V/cell" &&
      perString.includes("55.2") &&
      perString.includes("42.55") &&
      !/55\.199|42\.5500/.test(perString) &&
      perString === "by vendor / 55.2 / 42.55 V (23 cells)" &&
      basePerCell === "by vendor" &&
      basePerString === "by vendor",
    `${slice(vwRes)}; perCell=${String(perCell)}; perString=${String(perString)}; basePerCell=${String(basePerCell)}; basePerString=${String(basePerString)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all rack-drawings runtime acceptance assertions passed.");
}

void main();
