/**
 * Deterministic scene invariants (EBATT-593 Sprint 5; ADR-035 decision 1, piece 1,
 * carried from EBATT-565 D10). Ported from the bake-off reference
 * docs/plans/dsc-bakeoff-harness/invariants.ts.txt (10/10 seeded defects, 0/10
 * false positives) to the ADR-024 `kind` union. Pure: a SceneData in, failure
 * strings out ([] = pass). No browser, no pixels.
 */
import { assertNever } from "./assert-never";
import { elevationFrame, presetsFor, sceneBoundsFor, type CameraPreset, type SceneBounds } from "./camera-presets";
import type { PositionedUnit, SceneData } from "./scene-types";
import type { LayoutCandidate } from "@/lib/spatial/types";

/** The candidate fields the validated-footprint invariant reads. */
export type ValidatedSlots = Pick<LayoutCandidate, "positions" | "effectiveRackWidth" | "effectiveRackDepth" | "enclosureFootprint">;

export interface SceneInvariantExpectation {
  count: number;
  /** "leftmost": exactly one chargerCabinet, at the minimum x. Absent: none. */
  chargerTag?: "leftmost";
  /** EBATT-619: the scene's source candidate; present ⇒ validatedFootprintFailures also runs. */
  candidate?: ValidatedSlots;
}

/** Mirrors apply-preset.ts's ORTHO_PADDING (source-pinned by the test). */
export const ORTHO_PADDING = 1.3;
const EPS = 1e-6;
/** Catalogue-dimension tolerance, m: half a millimetre (mm catalogue values through the m conversion). */
const DIM_TOL_M = 0.0005;
/** Validated-slot tolerance, m (EBATT-619): 1 mm. */
const SLOT_TOL_M = 0.001;

/** Plan-view (XZ) footprint [x0, x1, z0, z1], honouring quarter turns. */
export function unitFootprint(u: PositionedUnit): [number, number, number, number] {
  const { width: w, depth: d } = u.data.cabinet;
  const quarter = Math.round(u.rotation / (Math.PI / 2)) % 2 !== 0;
  const [hx, hz] = quarter ? [d / 2, w / 2] : [w / 2, d / 2];
  return [u.position.x - hx, u.position.x + hx, u.position.z - hz, u.position.z + hz];
}

/** EBATT-619 (#1505): every unit is drawn on the slot the optimizer validated — its plan footprint
 *  shares the slot's centre and lies inside the slot (±1 mm). A unit the size of its slot (every
 *  cabinet, rack and equipment unit) is therefore drawn on exactly the validated footprint; a smaller
 *  one (a DC battery enclosure, a narrower charger envelope) is centred in it. Matched by rackId.
 *  EBATT-623: an enclosure (rackIndex ≥ 1) of an `enclosures` candidate is checked against `enclosureFootprint`. */
export function validatedFootprintFailures(s: SceneData, c: ValidatedSlots): string[] {
  const byId = new Map(c.positions.map((p) => [p.rackId, p]));
  const [hl, hw] = [s.room.length / 2, s.room.width / 2];
  return s.cabinets.flatMap((u) => {
    const p = byId.get(u.rackId);
    if (!p) return [`${u.rackId} has no validated position`];
    const [x0, x1, z0, z1] = unitFootprint(u);
    const drawn = [x0 + hl, x1 + hl, z0 + hw, z1 + hw];
    const e = p.rackIndex >= 1 ? c.enclosureFootprint : undefined; // EBATT-623: rack-2..k+1 validated at the enclosure size
    const slot = [p.x, p.x + (e?.width ?? c.effectiveRackWidth), p.y, p.y + (e?.depth ?? c.effectiveRackDepth)];
    const off = (k: 0 | 2): boolean =>
      Math.abs(drawn[k] + drawn[k + 1] - slot[k] - slot[k + 1]) / 2 > SLOT_TOL_M
      || drawn[k] < slot[k] - SLOT_TOL_M || drawn[k + 1] > slot[k + 1] + SLOT_TOL_M;
    const show = (v: number[]): string => v.map((n) => n.toFixed(3)).join(",");
    return off(0) || off(2) ? [`${u.rackId} drawn [${show(drawn)}] off validated slot [${show(slot)}]`] : [];
  });
}

/** y = 0, except a wall-mounted equipment rack, which sits at its mounting height. */
function expectedBaseY(u: PositionedUnit): number {
  return u.kind === "equipmentRack" && u.elevation.wallMounted ? u.elevation.plinthM : 0;
}

/** The catalogue dims [w, d, h] (m) a unit must equal; null when the scene holds no reference. */
function catalogueDims(s: SceneData, u: PositionedUnit, i: number): [number, number, number] | null {
  switch (u.kind) {
    case "dcEnclosure": { const e = s.dcSystem?.enclosures[i]; return e ? [e.widthMm / 1000, e.depthMm / 1000, e.heightMm / 1000] : null; }
    case "chargerCabinet": { const e = s.chargerEnvelope; return e ? [e.widthMm / 1000, e.depthMm / 1000, e.heightMm / 1000] : null; }
    case "openRack": return [u.data.cabinet.width, u.data.cabinet.depth, u.rack.frameHeightM];
    case "equipmentRack": return [u.elevation.widthM, u.elevation.depthM, u.elevation.heightM];
    case "cabinet": return null;
    default: return assertNever(u);
  }
}

/** Screen axes and scene extents per orthographic preset, as SceneController.applyPreset
 *  picks them (plan: length × width; front: length × height; side/section: width × height).
 *  "front-elevation" is the focus-less fallback, mirroring apply-preset's orthoFrame. */
const ORTHO_AXES: Record<string, { a: "x" | "z"; b: "y" | "z"; sa: "length" | "width"; sb: "width" | "height" }> = {
  plan: { a: "x", b: "z", sa: "length", sb: "width" },
  front: { a: "x", b: "y", sa: "length", sb: "height" },
  side: { a: "z", b: "y", sa: "width", sb: "height" },
  section: { a: "z", b: "y", sa: "width", sb: "height" },
  "front-elevation": { a: "x", b: "y", sa: "length", sb: "height" },
};

/** Whatever the viewport aspect, applyPreset's zoom min(viewW/(sw·P), viewH/(sh·P)) shows at
 *  least sw·P/2 × sh·P/2 around the preset target. Isometric (perspective, fitToSphere) is
 *  excluded until its room-crop fix (ADR-035 §Consequences). Front elevation with a rack
 *  focus (EBATT-597) is checked against the rack frame (elevationFailures). */
export function viewVolumeFailures(
  s: SceneData, presets: readonly CameraPreset[] = presetsFor(sceneBoundsFor(s)),
): string[] {
  const bounds = sceneBoundsFor(s);
  const f: string[] = [];
  for (const p of presets.filter((q) => q.orthographic)) {
    const frame = elevationFrame(p, bounds);
    if (frame) { f.push(...elevationFailures(s, p, bounds, frame)); continue; }
    const ax = ORTHO_AXES[p.name];
    if (!ax) { f.push(`unmodelled orthographic preset ${p.name}`); continue; }
    const [tx, ty, tz] = p.getTarget(s.room);
    const centre = { x: tx, y: ty, z: tz };
    const half = { a: (s.room[ax.sa] * ORTHO_PADDING) / 2, b: (s.room[ax.sb] * ORTHO_PADDING) / 2 };
    for (const u of s.cabinets) {
      const [x0, x1, z0, z1] = unitFootprint(u);
      const ext = { x: [x0, x1], z: [z0, z1], y: [u.position.y, u.position.y + u.data.cabinet.height] };
      const out = (k: "x" | "y" | "z", h: number): boolean => ext[k][0] < centre[k] - h - EPS || ext[k][1] > centre[k] + h + EPS;
      if (out(ax.a, half.a) || out(ax.b, half.b)) f.push(`${u.rackId} outside the ${p.name} view volume`);
    }
  }
  return f;
}

/** Front elevation: screen-right is rack-local +X in world, (cos r, 0, −sin r); up is +Y. */
function elevationFailures(
  s: SceneData, p: CameraPreset, b: SceneBounds, frame: { width: number; height: number; padding: number },
): string[] {
  const r = b.focus?.rotation ?? 0;
  const [ux, uz] = [Math.cos(r), -Math.sin(r)];
  const [tx, ty, tz] = p.getTarget(b);
  const ca = tx * ux + tz * uz;
  const [halfA, halfB] = [(frame.width * frame.padding) / 2, (frame.height * frame.padding) / 2];
  // EBATT-606: Front elevation frames the rack (sceneBoundsFor's focus); battery cabinets beside it are
  // framed and checked by Plan / Front / Iso like every unit.
  return s.cabinets.filter((u) => u.kind === "equipmentRack").flatMap((u) => {
    const [x0, x1, z0, z1] = unitFootprint(u);
    const proj = [x0 * ux + z0 * uz, x0 * ux + z1 * uz, x1 * ux + z0 * uz, x1 * ux + z1 * uz];
    const outA = Math.min(...proj) < ca - halfA - EPS || Math.max(...proj) > ca + halfA + EPS;
    const outB = u.position.y < ty - halfB - EPS || u.position.y + u.data.cabinet.height > ty + halfB + EPS;
    return outA || outB ? [`${u.rackId} outside the ${p.name} view volume`] : [];
  });
}

/** Runs the seven ADR-035 invariants (count, overlap, base y, single orientation, catalogue
 *  dims, charger tag, bottom-up tier fill), plus the validated-footprint one (EBATT-619) when
 *  `exp.candidate` is given, plus the orthographic view-volume check (which covers Front
 *  elevation, for the equipment rack only, when the scene holds one); returns failure
 *  strings, `[]` = pass. */
export function checkSceneInvariants(s: SceneData, exp: SceneInvariantExpectation): string[] {
  const f: string[] = [];
  const us = s.cabinets;
  if (us.length !== exp.count) f.push(`count ${us.length} != ${exp.count}`);
  for (let i = 0; i < us.length; i++) for (let j = i + 1; j < us.length; j++) {
    const a = unitFootprint(us[i]), b = unitFootprint(us[j]);
    const ox = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
    const oz = Math.min(a[3], b[3]) - Math.max(a[2], b[2]);
    if (ox > EPS && oz > EPS) f.push(`overlap ${us[i].rackId}/${us[j].rackId} ${(ox * oz).toFixed(3)} m2`);
  }
  for (const u of us) {
    const want = expectedBaseY(u);
    if (Math.abs(u.position.y - want) > EPS) f.push(`${u.rackId} base y=${u.position.y} != ${want}`);
  }
  const rots = new Set(us.map((u) => (((u.rotation % Math.PI) + Math.PI) % Math.PI).toFixed(4)));
  if (rots.size > 1) f.push(`mixed orientation ${[...rots].join(",")}`);
  us.forEach((u, i) => {
    const want = catalogueDims(s, u, i);
    const got = [u.data.cabinet.width, u.data.cabinet.depth, u.data.cabinet.height];
    if (want && want.some((w, k) => Math.abs(w - got[k]) > DIM_TOL_M)) f.push(`${u.rackId} dims ${got.join("x")} != ${want.join("x")}`);
  });
  const chargers = us.flatMap((u, i) => (u.kind === "chargerCabinet" ? [i] : []));
  if (exp.chargerTag === "leftmost") {
    const left = us.reduce((m, u, i) => (u.position.x < us[m].position.x ? i : m), 0);
    if (chargers.length !== 1 || chargers[0] !== left) f.push("charger tag not on the leftmost unit");
  } else if (chargers.length > 0) f.push("unexpected charger tag");
  for (const u of us) {
    if (u.kind !== "openRack") continue;
    const t = u.rack.perTierBatteryCounts;
    for (let k = 1; k < t.length; k++) {
      const cap = u.rack.unitsAlongLength * u.rack.tierDepthPositions[k - 1];
      if (t[k] > 0 && t[k - 1] < cap) f.push(`${u.rackId} not filled bottom-up [${t.join(",")}]`);
    }
  }
  if (exp.candidate) f.push(...validatedFootprintFailures(s, exp.candidate));
  return [...f, ...viewVolumeFailures(s)];
}
