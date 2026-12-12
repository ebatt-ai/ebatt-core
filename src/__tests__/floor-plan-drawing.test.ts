/**
 * Floor plan drawing layout computation tests.
 * Tests coordinate scaling, cabinet rect computation, clearance zones,
 * dimension annotations, scale bar, and complete layout generation.
 * @react-pdf Document rendering cannot be tested with jsdom.
 *
 * EBATT-045 Sprint 1.
 */
import { describe, it, expect } from 'vitest';
import {
  computeScale,
  computeCabinetRects,
  computeClearanceZones,
  computeDimensionAnnotations,
  computeScaleBar,
  computeFloorPlanLayout,
  type FloorPlanInput,
} from '@/lib/drawings/floor-plan-layout';
import type { BatteryPosition } from '@/lib/spatial/types';
import type { ClearanceViolation } from '@/lib/spatial/clearance-validator';
import { IEEE_484 } from '@/lib/spatial/constants';

/* ─── Test fixtures ─── */

function makePosition(overrides: Partial<BatteryPosition> = {}): BatteryPosition {
  return {
    x: 1.0,
    y: 1.0,
    z: 0,
    rackId: 'rack-1',
    rackIndex: 0,
    rowIndex: 0,
    ...overrides,
  };
}

function makeViolation(overrides: Partial<ClearanceViolation> = {}): ClearanceViolation {
  return {
    type: 'working_space',
    standard: 'IEEE-484',
    placementIndex: 0,
    placementLabel: 'rack-1',
    requiredClearance: 0.914,
    actualClearance: 0.5,
    direction: 'north',
    suggestion: 'Increase north clearance to 914mm',
    ...overrides,
  };
}

function makeFloorPlanInput(overrides: Partial<FloorPlanInput> = {}): FloorPlanInput {
  return {
    room: { length: 10, width: 6 },
    positions: [makePosition()],
    rackWidth: 0.6,
    rackDepth: 0.4,
    violations: [],
    ...overrides,
  };
}

/* ─── computeScale ─── */

describe('computeScale', () => {
  it('should return positive scale factor', () => {
    const { scale } = computeScale(10, 6);
    expect(scale).toBeGreaterThan(0);
  });

  it('should preserve aspect ratio (use smaller scale)', () => {
    const { scale } = computeScale(20, 5);
    // Width-constrained room should use scaleX
    const result = computeScale(20, 5);
    expect(result.scale).toBeGreaterThan(0);
    // Verify room fits in drawing area
    expect(20 * result.scale).toBeLessThanOrEqual(722); // DRAW_WIDTH
    expect(5 * result.scale).toBeLessThanOrEqual(400); // approx DRAW_HEIGHT
  });

  it('should center room with positive offsets', () => {
    const { offsetX, offsetY } = computeScale(10, 6);
    expect(offsetX).toBeGreaterThan(0);
    expect(offsetY).toBeGreaterThan(0);
  });

  it('should handle square rooms', () => {
    const { scale, offsetX, offsetY } = computeScale(5, 5);
    expect(scale).toBeGreaterThan(0);
    expect(offsetX).toBeGreaterThan(0);
    expect(offsetY).toBeGreaterThan(0);
  });

  it('should handle very wide rooms', () => {
    const { scale } = computeScale(50, 3);
    expect(scale).toBeGreaterThan(0);
    // Room width should fit
    expect(50 * scale).toBeLessThanOrEqual(722);
  });

  it('should handle very tall rooms', () => {
    const { scale } = computeScale(3, 20);
    expect(scale).toBeGreaterThan(0);
    // Room height should fit
    expect(20 * scale).toBeLessThanOrEqual(420);
  });
});

/* ─── computeCabinetRects ─── */

describe('computeCabinetRects', () => {
  it('should scale positions from meters to points', () => {
    const positions = [makePosition({ x: 2, y: 3 })];
    const scale = 50; // 50 pts per meter
    const rects = computeCabinetRects(positions, 0.6, 0.4, [], scale);

    expect(rects).toHaveLength(1);
    expect(rects[0].x).toBe(100); // 2 * 50
    expect(rects[0].y).toBe(150); // 3 * 50
    expect(rects[0].width).toBe(30); // 0.6 * 50
    expect(rects[0].height).toBe(20); // 0.4 * 50
  });

  it('should mark cabinets with no violations as compliant', () => {
    const positions = [makePosition()];
    const rects = computeCabinetRects(positions, 0.6, 0.4, [], 50);
    expect(rects[0].isCompliant).toBe(true);
  });

  it('should mark cabinets with violations as non-compliant', () => {
    const positions = [makePosition({ rackIndex: 0 })];
    const violations = [makeViolation({ placementIndex: 0 })];
    const rects = computeCabinetRects(positions, 0.6, 0.4, violations, 50);
    expect(rects[0].isCompliant).toBe(false);
  });

  it('should not affect other racks when one has violations', () => {
    const positions = [
      makePosition({ rackIndex: 0, rackId: 'rack-1' }),
      makePosition({ rackIndex: 1, rackId: 'rack-2', x: 3 }),
    ];
    const violations = [makeViolation({ placementIndex: 0 })];
    const rects = computeCabinetRects(positions, 0.6, 0.4, violations, 50);
    expect(rects[0].isCompliant).toBe(false);
    expect(rects[1].isCompliant).toBe(true);
  });

  it('should preserve rackId and rackIndex', () => {
    const positions = [makePosition({ rackId: 'my-rack', rackIndex: 7 })];
    const rects = computeCabinetRects(positions, 0.6, 0.4, [], 50);
    expect(rects[0].rackId).toBe('my-rack');
    expect(rects[0].rackIndex).toBe(7);
  });

  it('should handle empty positions array', () => {
    const rects = computeCabinetRects([], 0.6, 0.4, [], 50);
    expect(rects).toHaveLength(0);
  });

  it('should handle multiple violations on same rack', () => {
    const positions = [makePosition({ rackIndex: 0 })];
    const violations = [
      makeViolation({ placementIndex: 0, direction: 'north' }),
      makeViolation({ placementIndex: 0, direction: 'south' }),
    ];
    const rects = computeCabinetRects(positions, 0.6, 0.4, violations, 50);
    expect(rects[0].isCompliant).toBe(false);
  });
});

/* ─── computeClearanceZones ─── */

describe('computeClearanceZones', () => {
  it('should create one zone per position', () => {
    const positions = [makePosition(), makePosition({ rackIndex: 1, rackId: 'rack-2', x: 3 })];
    const zones = computeClearanceZones(positions, 0.6, 0.4, 50);
    expect(zones).toHaveLength(2);
  });

  it('should extend zone by IEEE 484 clearances', () => {
    const positions = [makePosition({ x: 2, y: 2 })];
    const scale = 100;
    const zones = computeClearanceZones(positions, 0.6, 0.4, scale);

    // Zone x = (pos.x - maintenanceAccess) * scale
    expect(zones[0].x).toBeCloseTo((2 - IEEE_484.MAINTENANCE_ACCESS) * scale, 2);
    // Zone width includes maintenance on both sides
    expect(zones[0].width).toBeCloseTo((0.6 + IEEE_484.MAINTENANCE_ACCESS * 2) * scale, 2);
  });

  it('should include clearance labels with mm values', () => {
    const positions = [makePosition()];
    const zones = computeClearanceZones(positions, 0.6, 0.4, 50);
    expect(zones[0].labels.length).toBeGreaterThan(0);
    // Working space label
    const bottomLabel = zones[0].labels.find(l => l.position === 'bottom');
    expect(bottomLabel).toBeDefined();
    expect(bottomLabel!.text).toBe('914mm');
    // Maintenance access label
    const leftLabel = zones[0].labels.find(l => l.position === 'left');
    expect(leftLabel).toBeDefined();
    expect(leftLabel!.text).toBe('610mm');
  });

  it('should handle empty positions', () => {
    const zones = computeClearanceZones([], 0.6, 0.4, 50);
    expect(zones).toHaveLength(0);
  });
});

/* ─── computeDimensionAnnotations ─── */

describe('computeDimensionAnnotations', () => {
  it('should create two annotations (top and left)', () => {
    const dims = computeDimensionAnnotations(10, 6, 50);
    expect(dims).toHaveLength(2);
  });

  it('should label top dimension with room length', () => {
    const dims = computeDimensionAnnotations(10, 6, 50);
    const topDim = dims.find(d => d.side === 'top');
    expect(topDim).toBeDefined();
    expect(topDim!.label).toBe('10.0m');
    expect(topDim!.x2).toBe(500); // 10 * 50
  });

  it('should label left dimension with room width', () => {
    const dims = computeDimensionAnnotations(10, 6, 50);
    const leftDim = dims.find(d => d.side === 'left');
    expect(leftDim).toBeDefined();
    expect(leftDim!.label).toBe('6.0m');
    expect(leftDim!.y2).toBe(300); // 6 * 50
  });

  it('should format decimal dimensions correctly', () => {
    const dims = computeDimensionAnnotations(8.5, 4.2, 100);
    const topDim = dims.find(d => d.side === 'top');
    expect(topDim!.label).toBe('8.5m');
    const leftDim = dims.find(d => d.side === 'left');
    expect(leftDim!.label).toBe('4.2m');
  });
});

/* ─── computeScaleBar ─── */

describe('computeScaleBar', () => {
  it('should return a scale bar with positive length', () => {
    const bar = computeScaleBar(50, 10);
    expect(bar.lengthPt).toBeGreaterThan(0);
    expect(bar.lengthM).toBeGreaterThan(0);
  });

  it('should pick 1m for small rooms', () => {
    const bar = computeScaleBar(100, 3);
    expect(bar.lengthM).toBe(1);
  });

  it('should pick 2m for medium rooms', () => {
    const bar = computeScaleBar(50, 10);
    expect(bar.lengthM).toBe(2);
  });

  it('should pick 5m for large rooms', () => {
    const bar = computeScaleBar(20, 30);
    expect(bar.lengthM).toBe(5);
  });

  it('should scale bar length correctly', () => {
    const scale = 50;
    const bar = computeScaleBar(scale, 10);
    expect(bar.lengthPt).toBe(bar.lengthM * scale);
  });

  it('should not exceed room length', () => {
    const bar = computeScaleBar(200, 2);
    expect(bar.lengthM).toBeLessThanOrEqual(2);
  });
});

/* ─── computeFloorPlanLayout ─── */

describe('computeFloorPlanLayout', () => {
  it('should compute a complete layout', () => {
    const input = makeFloorPlanInput();
    const layout = computeFloorPlanLayout(input);

    expect(layout.scale).toBeGreaterThan(0);
    expect(layout.roomRect.width).toBeGreaterThan(0);
    expect(layout.roomRect.height).toBeGreaterThan(0);
    expect(layout.cabinets).toHaveLength(1);
    expect(layout.clearanceZones).toHaveLength(1);
    expect(layout.dimensions).toHaveLength(2);
    expect(layout.scaleBar.lengthPt).toBeGreaterThan(0);
  });

  it('should preserve original room dimensions', () => {
    const input = makeFloorPlanInput({ room: { length: 12, width: 8 } });
    const layout = computeFloorPlanLayout(input);
    expect(layout.roomLengthM).toBe(12);
    expect(layout.roomWidthM).toBe(8);
  });

  it('should preserve rack dimensions', () => {
    const input = makeFloorPlanInput({ rackWidth: 0.8, rackDepth: 0.5 });
    const layout = computeFloorPlanLayout(input);
    expect(layout.rackWidthM).toBe(0.8);
    expect(layout.rackDepthM).toBe(0.5);
  });

  it('should handle single cabinet layout', () => {
    const input = makeFloorPlanInput({
      positions: [makePosition()],
      violations: [],
    });
    const layout = computeFloorPlanLayout(input);
    expect(layout.cabinets).toHaveLength(1);
    expect(layout.cabinets[0].isCompliant).toBe(true);
  });

  it('should handle many cabinets', () => {
    const positions = Array.from({ length: 20 }, (_, i) =>
      makePosition({ rackIndex: i, rackId: `rack-${i + 1}`, x: 1 + (i % 5) * 1.5, y: 1 + Math.floor(i / 5) * 1.2 })
    );
    const input = makeFloorPlanInput({ positions });
    const layout = computeFloorPlanLayout(input);
    expect(layout.cabinets).toHaveLength(20);
  });

  it('should handle layout with violations', () => {
    const input = makeFloorPlanInput({
      positions: [makePosition({ rackIndex: 0 }), makePosition({ rackIndex: 1, rackId: 'rack-2', x: 3 })],
      violations: [makeViolation({ placementIndex: 0 })],
    });
    const layout = computeFloorPlanLayout(input);
    expect(layout.cabinets[0].isCompliant).toBe(false);
    expect(layout.cabinets[1].isCompliant).toBe(true);
  });

  it('should handle empty layout (no cabinets)', () => {
    const input = makeFloorPlanInput({ positions: [] });
    const layout = computeFloorPlanLayout(input);
    expect(layout.cabinets).toHaveLength(0);
    expect(layout.clearanceZones).toHaveLength(0);
    expect(layout.roomRect.width).toBeGreaterThan(0);
  });

  it('should produce consistent room rect scale', () => {
    const input = makeFloorPlanInput({ room: { length: 10, width: 6 } });
    const layout = computeFloorPlanLayout(input);
    expect(layout.roomRect.width).toBeCloseTo(10 * layout.scale, 2);
    expect(layout.roomRect.height).toBeCloseTo(6 * layout.scale, 2);
  });
});
