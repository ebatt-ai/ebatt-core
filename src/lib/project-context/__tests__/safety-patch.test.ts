// EBATT-251 Sprint 4: buildSafetyVentilationPatch unit tests.
import { describe, it, expect } from 'vitest';
import { buildSafetyVentilationPatch } from '../safety-patch';
import type {
  ConcentrationCell,
  H2VisualizationResult,
} from '../../h2-visualization/types';

function makeH2Result(): H2VisualizationResult {
  const cells: ConcentrationCell[] = Array.from({ length: 4 }, (_, i) => ({
    row: Math.floor(i / 2),
    col: i % 2,
    centerX: i,
    centerY: i,
    concentration: 0.5 + i * 0.4,
    zone: i === 3 ? 'danger' : 'safe',
  }));
  return {
    grid: {
      rows: 2,
      cols: 2,
      cellSize: 0.5,
      cells,
      maxConcentration: 1.7,
      minConcentration: 0.5,
    },
    zoneSummary: [
      { zone: 'safe', cellCount: 3, areaPercent: 75 },
      { zone: 'danger', cellCount: 1, areaPercent: 25 },
    ],
    isCompliant: false,
    safeAreaPercent: 75,
    dangerAreaPercent: 25,
    recommendations: ['Increase ventilation'],
  };
}

describe('buildSafetyVentilationPatch', () => {
  it('advances stage to max(9, prior), never regresses, and sends no stageStatuses', () => {
    const fromEarly = buildSafetyVentilationPatch({
      priorStage: 5,
    });
    expect(fromEarly.stage).toBe(9);
    expect(fromEarly).not.toHaveProperty('stageStatuses');

    const fromLater = buildSafetyVentilationPatch({
      priorStage: 10,
    });
    expect(fromLater.stage).toBe(10);
    expect(fromLater).not.toHaveProperty('stageStatuses');
  });

  it('persists the H2 summary only — never the grid cells', () => {
    const patch = buildSafetyVentilationPatch({
      h2ZoneResult: makeH2Result(),
      priorStage: 9,
      inputsHash: 'abc123',
    });

    expect(patch.h2ZoneResult).toBeTruthy();
    const summary = patch.h2ZoneResult as Record<string, unknown>;
    expect(summary.isCompliant).toBe(false);
    expect(summary.maxConcentration).toBe(1.7);
    expect(summary.inputsHash).toBe('abc123');
    // No grid, no cells — the ~200 KB grid must never reach the DB.
    expect(summary.grid).toBeUndefined();
    expect(JSON.stringify(patch.h2ZoneResult)).not.toContain('cells');
    expect(JSON.stringify(patch.h2ZoneResult)).not.toContain('"col"');
  });

  it('passes ventilationResult through verbatim', () => {
    const vent = { fanSystem: { totalFans: 3 }, apertureArea: 1.25, nested: { a: [1, 2] } };
    const patch = buildSafetyVentilationPatch({
      ventilationResult: vent,
      priorStage: 9,
    });
    expect(patch.ventilationResult).toEqual(vent);
    // Same reference — stored verbatim, not reshaped.
    expect(patch.ventilationResult).toBe(vent);
  });

  it('omits h2ZoneResult and ventilationResult when not provided', () => {
    const patch = buildSafetyVentilationPatch({ priorStage: 9 });
    expect('h2ZoneResult' in patch).toBe(false);
    expect('ventilationResult' in patch).toBe(false);
  });
});
