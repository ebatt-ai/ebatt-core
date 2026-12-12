// EBATT-BUGFIX-2373: the GA plan draws the studio's room north-up. Input y (sceneToRoomPlan) runs from the north wall
// towards the south; the sheet and the DXF draw +y north, so every cabinet-derived element must be mirrored about
// y = W/2. This runs the studio frame through the real path (sceneToRoomPlan → projectRoomPlan): the owner's
// PRJ-27569B room, with the battery against the north wall and V3 on the south wall.
import { describe, expect, it } from 'vitest';
import { sceneToRoomPlan } from '../../3d/scene-to-room-plan';
import { floorTint } from '../../3d/floor-tint';
import type { SceneData } from '../../3d/spatial-bridge';
import type { EquipmentRackSceneData, PositionedCabinet } from '../../3d/scene-types';
import { IEEE_484 } from '../../spatial/constants';
import { projectRoomPlan } from '../project-room-plan';
import type { Rect } from '../sheet-model';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';

const L = 6;
const W = 6;
const MM = 1000;
const TOL_M = 1e-6;
const SYSTEM_VOLTAGE = 120;

type KindFields = { kind: 'cabinet' } | { kind: 'equipmentRack'; elevation: EquipmentRackSceneData };

/** Minimal PositionedCabinet for the fields sceneToRoomPlan reads; only `data` is cast. */
function unit(over: { rackId: string; x: number; z: number; width: number; depth: number; fields: KindFields;
  enclosed?: true }): PositionedCabinet {
  const cab = { cabinet: { width: over.width, depth: over.depth } };
  return {
    position: { x: over.x, y: 0, z: over.z },
    rotation: 0,
    data: cab as unknown as PositionedCabinet['data'],
    isCompliant: true,
    violations: [],
    rackId: over.rackId,
    batteryCount: 4,
    ...(over.enclosed ? { enclosed: true as const } : {}),
    ...over.fields,
  } as PositionedCabinet;
}

// sceneToRoomPlan never reads the elevation, so an empty one keeps this file free of the rack fixtures.
const ELEVATION = {} as EquipmentRackSceneData;
const BATTERY = { rackId: 'C1', x: -0.1, z: -2.6, width: 0.8, depth: 0.6, fields: { kind: 'cabinet' } } as const;
const RACK = { rackId: 'EQ1', x: -1.786, z: -1.736, width: 0.6, depth: 0.7,
  fields: { kind: 'equipmentRack', elevation: ELEVATION } } as const;

function scene(enclosed: boolean): SceneData {
  return {
    room: { length: L, width: W, height: 3 },
    cabinets: [unit({ ...BATTERY, ...(enclosed ? { enclosed: true as const } : {}) }), unit(RACK)],
    roomAnalysis: {} as SceneData['roomAnalysis'],
    bestCandidateId: 'c1',
    ventPorts: [
      { id: 'p1', wall: 'west', offset: 1.938, type: 'inlet' },
      { id: 'p2', wall: 'west', offset: 3.207, type: 'outlet' },
      { id: 'p3', wall: 'south', offset: 2.061, type: 'outlet' },
    ],
  } as SceneData;
}

/** A drawn region's centre mapped back to the scene's centre-origin metres (the drawing draws +y north). */
const toScene = (r: Rect): { x: number; z: number } =>
  ({ x: (r.x + r.w / 2) / MM - L / 2, z: W / 2 - (r.y + r.h / 2) / MM });

describe('EBATT-BUGFIX-2373: the GA plan is drawn north-up', () => {
  const input = sceneToRoomPlan(scene(false));
  const { view } = projectRoomPlan(input);
  const equipment = view.rects.filter((r) => r.layer === 'EQUIPMENT');
  const hatches = view.hatches.filter((h) => h.layer === 'CLEARANCE').map((h) => h.region);

  it('should keep the input frame north → south (sceneToRoomPlan unchanged)', () => {
    const [c1, eq1] = input.cabinets;
    expect(c1.xM).toBeCloseTo(2.5, 9);
    expect(c1.yM).toBeCloseTo(0.1, 9);
    expect(eq1.xM).toBeCloseTo(0.914, 9);
    expect(eq1.yM).toBeCloseTo(0.914, 9);
  });

  it('should draw the north-wall battery in the north half and the rack beside it', () => {
    const [c1, eq1] = equipment;
    expect(c1.y).toBeGreaterThanOrEqual((W * MM) / 2);
    for (const [r, want] of [[c1, { x: 2500, y: 5300, w: 800, h: 600 }], [eq1, { x: 914, y: 4386, w: 600, h: 700 }]] as const) {
      expect(r.x).toBeCloseTo(want.x, 6);
      expect(r.y).toBeCloseTo(want.y, 6);
      expect(r.w).toBeCloseTo(want.w, 6);
      expect(r.h).toBeCloseTo(want.h, 6);
    }
  });

  it('should draw the south outlet V3 on the bottom edge', () => {
    const v3 = view.symbols.find((s) => s.kind === 'outlet' && s.inwardNormal?.y === 1);
    expect(v3?.at).toEqual({ x: 2061, y: 0 });
  });

  it('should draw each CLEARANCE hatch where the 3D clearance zone is (front at +z)', () => {
    const units = [BATTERY, RACK];
    // Pre-EBATT-780 (revertE780View): one unclipped envelope per unit.
    const legacy = revertE780View(view, input).hatches.filter((h) => h.layer === 'CLEARANCE').map((h) => h.region);
    expect(legacy).toHaveLength(units.length);
    units.forEach((u, i) => {
      const back = toScene(legacy[i]);
      // IEEE 484 zone: rear maintenance (north, −z) to front working space (+z).
      const zCentre = u.z + (IEEE_484.WORKING_SPACE - IEEE_484.MAINTENANCE_ACCESS) / 2;
      expect(Math.abs(back.x - u.x)).toBeLessThan(TOL_M);
      expect(Math.abs(back.z - zCentre)).toBeLessThan(TOL_M);
    });
    // EBATT-780: four arms per unit (C1's rear arm clipped to the 100 mm before the north wall); each unit's first
    // piece is its front working space, centred on the unit in x and in front of it (+z).
    expect(hatches).toHaveLength(8);
    units.forEach((u, i) => {
      const front = toScene(hatches[4 * i]);
      expect(Math.abs(front.x - u.x)).toBeLessThan(TOL_M);
      expect(Math.abs(front.z - (u.z + u.depth / 2 + IEEE_484.WORKING_SPACE / 2))).toBeLessThan(TOL_M);
    });
  });

  it('should draw an enclosed front hatch on the 3D floor-tint side (ADR-035 D1 on the real path)', () => {
    const s = scene(true);
    const region = projectRoomPlan(sceneToRoomPlan(s, SYSTEM_VOLTAGE)).view.hatches[0].region;
    // 120 V Condition 3 -> 0.914 m front working space (EBATT-811): the hatch starts at
    // 6000 - (100 + 600 + 914) mm = 4386 mm and still ends at the unit's front face, 5300 mm.
    expect(region.y).toBeCloseTo(4386, 6);
    expect(region.y + region.h).toBeCloseTo(5300, 6);
    const [band] = floorTint(s, SYSTEM_VOLTAGE).bands;
    const back = toScene(region);
    expect(Math.abs(back.x - band.x)).toBeLessThan(TOL_M);
    expect(Math.abs(back.z - band.z)).toBeLessThan(TOL_M);
  });
});
