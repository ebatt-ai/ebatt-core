/**
 * Single-line diagram layout computation and symbol tests.
 * Tests coordinate positioning, element counts, connecting lines,
 * annotation content, battery type mapping, and edge cases.
 * @react-pdf Document rendering cannot be tested with jsdom.
 *
 * EBATT-045 Sprint 2.
 */
import { describe, it, expect } from 'vitest';
import {
  computeSLDLayout,
  SLD_CONSTANTS,
  type SLDLayoutInput,
  type SLDLayout,
} from '@/lib/drawings/sld-layout';
import {
  getBatteryStringHeight,
  getBatteryTypeLabel,
  SLD_COLORS,
} from '@/lib/drawings/sld-symbols';

/* ─── Test fixtures ─── */

function makeInput(overrides: Partial<SLDLayoutInput> = {}): SLDLayoutInput {
  return {
    systemVoltage: 125,
    batteryType: 'vrla',
    cellsInSeries: 60,
    stringCapacity: 1250,
    requiredCellCapacity: 1147,
    peakCurrent: 850,
    avgCurrent: 425,
    ...overrides,
  };
}

/* ─── Layout computation tests ─── */

describe('computeSLDLayout', () => {
  it('should produce 6 elements for standard input', () => {
    const layout = computeSLDLayout(makeInput());
    expect(layout.elements).toHaveLength(6);
  });

  it('should produce all 6 element types in correct order', () => {
    const layout = computeSLDLayout(makeInput());
    const types = layout.elements.map((el) => el.type);
    expect(types).toEqual([
      'busBar',
      'disconnectSwitch',
      'batteryString',
      'circuitBreaker',
      'charger',
      'ground',
    ]);
  });

  it('should produce 5 connecting lines between 6 elements', () => {
    const layout = computeSLDLayout(makeInput());
    expect(layout.connections).toHaveLength(5);
  });

  it('should produce 7 annotations for all spec fields', () => {
    const layout = computeSLDLayout(makeInput());
    expect(layout.annotations).toHaveLength(7);
  });

  it('should label bus bar with system voltage', () => {
    const layout = computeSLDLayout(makeInput({ systemVoltage: 250 }));
    const busBar = layout.elements[0];
    expect(busBar.label).toBe('250V DC');
  });

  it('should label battery string with cell count', () => {
    const layout = computeSLDLayout(makeInput({ cellsInSeries: 24 }));
    const battery = layout.elements[2];
    expect(battery.label).toBe('24 cells');
  });

  it('should label charger with peak current', () => {
    const layout = computeSLDLayout(makeInput({ peakCurrent: 500 }));
    const charger = layout.elements[4];
    expect(charger.label).toBe('Charger (500A)');
  });

  it('should position elements vertically (each y > previous y)', () => {
    const layout = computeSLDLayout(makeInput());
    for (let i = 1; i < layout.elements.length; i++) {
      expect(layout.elements[i].y).toBeGreaterThan(layout.elements[i - 1].y);
    }
  });

  it('should center elements horizontally around CENTER_X', () => {
    const layout = computeSLDLayout(makeInput());
    const centerX = SLD_CONSTANTS.CENTER_X;
    // Bus bar is centered: x + width/2 = CENTER_X
    const busBar = layout.elements[0];
    expect(busBar.x + busBar.width / 2).toBeCloseTo(centerX, 0);
  });

  it('should have connecting lines that are vertical (x1 === x2)', () => {
    const layout = computeSLDLayout(makeInput());
    for (const conn of layout.connections) {
      expect(conn.x1).toBe(conn.x2);
    }
  });

  it('should have connecting lines going downward (y2 > y1)', () => {
    const layout = computeSLDLayout(makeInput());
    for (const conn of layout.connections) {
      expect(conn.y2).toBeGreaterThan(conn.y1);
    }
  });

  it('should set svgWidth and svgHeight from constants', () => {
    const layout = computeSLDLayout(makeInput());
    expect(layout.svgWidth).toBe(SLD_CONSTANTS.DRAW_WIDTH);
    expect(layout.svgHeight).toBe(SLD_CONSTANTS.DRAW_HEIGHT);
  });

  it('should include battery type label from input', () => {
    const layout = computeSLDLayout(makeInput({ batteryType: 'lithium' }));
    expect(layout.batteryTypeLabel).toBe('LiFePO4 (Lithium Iron Phosphate)');
  });
});

/* ─── Annotation content tests ─── */

describe('SLD annotations', () => {
  it('should include system voltage annotation', () => {
    const layout = computeSLDLayout(makeInput({ systemVoltage: 125 }));
    const voltageAnn = layout.annotations.find((a) => a.label === 'System Voltage');
    expect(voltageAnn).toBeDefined();
    expect(voltageAnn!.value).toBe('125V DC');
  });

  it('should include cells in series annotation', () => {
    const layout = computeSLDLayout(makeInput({ cellsInSeries: 60 }));
    const cellsAnn = layout.annotations.find((a) => a.label === 'Cells in Series');
    expect(cellsAnn).toBeDefined();
    expect(cellsAnn!.value).toBe('60');
  });

  it('should include string capacity annotation', () => {
    const layout = computeSLDLayout(makeInput({ stringCapacity: 1250 }));
    const capAnn = layout.annotations.find((a) => a.label === 'String Capacity');
    expect(capAnn).toBeDefined();
    expect(capAnn!.value).toBe('1250 Ah');
  });

  it('should include peak current annotation', () => {
    const layout = computeSLDLayout(makeInput({ peakCurrent: 850.5 }));
    const peakAnn = layout.annotations.find((a) => a.label === 'Peak Current');
    expect(peakAnn).toBeDefined();
    expect(peakAnn!.value).toBe('850.5 A');
  });

  it('should include average current annotation', () => {
    const layout = computeSLDLayout(makeInput({ avgCurrent: 425 }));
    const avgAnn = layout.annotations.find((a) => a.label === 'Average Current');
    expect(avgAnn).toBeDefined();
    expect(avgAnn!.value).toBe('425.0 A');
  });

  it('should position annotations to the right of the bus bar', () => {
    const layout = computeSLDLayout(makeInput());
    const busBar = layout.elements[0];
    const busBarRightEdge = busBar.x + busBar.width;
    for (const ann of layout.annotations) {
      expect(ann.x).toBeGreaterThan(busBarRightEdge);
    }
  });
});

/* ─── Battery string height tests ─── */

describe('getBatteryStringHeight', () => {
  const cellHeight = 14;
  const gap = 2;

  it('should return correct height for single cell', () => {
    expect(getBatteryStringHeight(1, cellHeight, gap)).toBe(cellHeight);
  });

  it('should return correct height for 10 cells', () => {
    // 10 cells: 10 * (14 + 2) - 2 = 158
    expect(getBatteryStringHeight(10, cellHeight, gap)).toBe(10 * (cellHeight + gap) - gap);
  });

  it('should return correct height for 12 cells (max visible)', () => {
    // 12 cells: 12 * (14 + 2) - 2 = 190
    expect(getBatteryStringHeight(12, cellHeight, gap)).toBe(12 * (cellHeight + gap) - gap);
  });

  it('should use ellipsis layout for >12 cells', () => {
    // >12 cells: 3 * (14+2) + 26 + 3 * (14+2) = 48 + 26 + 48 = 122
    const height13 = getBatteryStringHeight(13, cellHeight, gap);
    const height60 = getBatteryStringHeight(60, cellHeight, gap);
    // Both >12 should have the same height (ellipsis compressed)
    expect(height13).toBe(height60);
  });

  it('should produce shorter height for >12 cells than for 12 cells', () => {
    const height12 = getBatteryStringHeight(12, cellHeight, gap);
    const height60 = getBatteryStringHeight(60, cellHeight, gap);
    expect(height60).toBeLessThan(height12);
  });
});

/* ─── Battery type label mapping ─── */

describe('getBatteryTypeLabel', () => {
  it('should return VRLA label', () => {
    expect(getBatteryTypeLabel('vrla')).toBe('VRLA (Valve-Regulated Lead-Acid)');
  });

  it('should return VLA label', () => {
    expect(getBatteryTypeLabel('vla')).toBe('VLA (Vented Lead-Acid)');
  });

  it('should return LiFePO4 label', () => {
    expect(getBatteryTypeLabel('lithium')).toBe('LiFePO4 (Lithium Iron Phosphate)');
  });

  it('should return NiCd label', () => {
    expect(getBatteryTypeLabel('nicad')).toBe('NiCd (Nickel-Cadmium)');
  });

  it('should return uppercase for unknown battery type', () => {
    expect(getBatteryTypeLabel('other')).toBe('OTHER');
  });
});

/* ─── Edge case tests ─── */

describe('SLD layout edge cases', () => {
  it('should handle single cell battery', () => {
    const layout = computeSLDLayout(makeInput({ cellsInSeries: 1 }));
    expect(layout.elements).toHaveLength(6);
    const battery = layout.elements[2];
    expect(battery.label).toBe('1 cells');
  });

  it('should handle very high voltage (500V)', () => {
    const layout = computeSLDLayout(makeInput({ systemVoltage: 500 }));
    const busBar = layout.elements[0];
    expect(busBar.label).toBe('500V DC');
  });

  it('should handle very low voltage (12V)', () => {
    const layout = computeSLDLayout(makeInput({ systemVoltage: 12 }));
    const busBar = layout.elements[0];
    expect(busBar.label).toBe('12V DC');
  });

  it('should handle large cell count (120 cells)', () => {
    const layout = computeSLDLayout(makeInput({ cellsInSeries: 120 }));
    const battery = layout.elements[2];
    expect(battery.label).toBe('120 cells');
    // Should still produce valid layout
    expect(layout.elements).toHaveLength(6);
    expect(layout.connections).toHaveLength(5);
  });

  it('should handle zero peak current', () => {
    const layout = computeSLDLayout(makeInput({ peakCurrent: 0 }));
    const charger = layout.elements[4];
    expect(charger.label).toBe('Charger (0A)');
  });

  it('should produce startY > 0', () => {
    const layout = computeSLDLayout(makeInput());
    expect(layout.startY).toBeGreaterThan(0);
  });
});

/* ─── SLD colors tests ─── */

describe('SLD_COLORS', () => {
  it('should define all required color keys', () => {
    expect(SLD_COLORS.busBar).toBeDefined();
    expect(SLD_COLORS.battery).toBeDefined();
    expect(SLD_COLORS.switch).toBeDefined();
    expect(SLD_COLORS.breaker).toBeDefined();
    expect(SLD_COLORS.charger).toBeDefined();
    expect(SLD_COLORS.ground).toBeDefined();
    expect(SLD_COLORS.wire).toBeDefined();
    expect(SLD_COLORS.label).toBeDefined();
    expect(SLD_COLORS.annotation).toBeDefined();
  });
});

/* ─── SLD constants tests ─── */

describe('SLD_CONSTANTS', () => {
  it('should define A4 portrait page dimensions', () => {
    expect(SLD_CONSTANTS.PAGE_WIDTH).toBe(595);
    expect(SLD_CONSTANTS.PAGE_HEIGHT).toBe(842);
  });

  it('should define positive page margin', () => {
    expect(SLD_CONSTANTS.PAGE_MARGIN).toBeGreaterThan(0);
  });

  it('should define drawing area smaller than page', () => {
    expect(SLD_CONSTANTS.DRAW_WIDTH).toBeLessThan(SLD_CONSTANTS.PAGE_WIDTH);
    expect(SLD_CONSTANTS.DRAW_HEIGHT).toBeLessThan(SLD_CONSTANTS.PAGE_HEIGHT);
  });

  it('should define CENTER_X at midpoint of drawing width', () => {
    expect(SLD_CONSTANTS.CENTER_X).toBe(SLD_CONSTANTS.DRAW_WIDTH / 2);
  });
});
