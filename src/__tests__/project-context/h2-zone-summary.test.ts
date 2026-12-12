// EBATT-245 Sprint 5: H2 zone summary reduction + hash determinism + stage-9 rule.
import { describe, it, expect } from 'vitest';
import {
  stableHash,
  summariseH2ZoneResult,
  type H2ZoneSummary,
} from '@/lib/project-context/h2-zone-summary';
import { buildH2ZonePatch } from '@/lib/project-context/calculator-hydrate';
import type { H2VisualizationResult } from '@/lib/h2-visualization/types';

function fakeResult(overrides: Partial<H2VisualizationResult> = {}): H2VisualizationResult {
  return {
    grid: {
      rows: 2,
      cols: 2,
      cellSize: 0.5,
      cells: [
        { row: 0, col: 0, centerX: 0.25, centerY: 0.25, concentration: 0.1, zone: 'safe' },
        { row: 0, col: 1, centerX: 0.75, centerY: 0.25, concentration: 0.2, zone: 'safe' },
        { row: 1, col: 0, centerX: 0.25, centerY: 0.75, concentration: 0.9, zone: 'caution' },
        { row: 1, col: 1, centerX: 0.75, centerY: 0.75, concentration: 1.4, zone: 'warning' },
      ],
      maxConcentration: 1.4,
      minConcentration: 0.1,
    },
    zoneSummary: [
      { zone: 'safe', cellCount: 2, areaPercent: 50 },
      { zone: 'caution', cellCount: 1, areaPercent: 25 },
      { zone: 'warning', cellCount: 1, areaPercent: 25 },
    ],
    isCompliant: true,
    safeAreaPercent: 50,
    dangerAreaPercent: 0,
    recommendations: [],
    ...overrides,
  };
}

describe('summariseH2ZoneResult', () => {
  it('drops the cell grid — no cells key anywhere in the output', () => {
    const summary = summariseH2ZoneResult(fakeResult());
    expect('cells' in summary).toBe(false);
    expect('grid' in summary).toBe(false);
    expect(JSON.stringify(summary)).not.toContain('"cells"');
  });

  it('carries zoneSummary, isCompliant, maxConcentration, inputsHash', () => {
    const result = fakeResult();
    const summary: H2ZoneSummary = summariseH2ZoneResult(result);
    expect(summary.zoneSummary).toEqual(result.zoneSummary);
    expect(summary.isCompliant).toBe(true);
    expect(summary.maxConcentration).toBe(1.4);
    expect(typeof summary.inputsHash).toBe('string');
    expect(summary.inputsHash.length).toBeGreaterThan(0);
  });

  it('honours an explicit inputsHash over the derived hash', () => {
    const derived = summariseH2ZoneResult(fakeResult());
    const explicit = summariseH2ZoneResult(fakeResult(), 'abc123');
    expect(explicit.inputsHash).toBe('abc123');
    expect(derived.inputsHash).not.toBe('abc123');
  });
});

describe('stableHash', () => {
  it('is deterministic: same input → same hash; changed maxConcentration → different hash', () => {
    const a = summariseH2ZoneResult(fakeResult());
    const b = summariseH2ZoneResult(fakeResult());
    expect(a.inputsHash).toBe(b.inputsHash);
    expect(stableHash({ x: 1 })).toBe(stableHash({ x: 1 }));

    const changed = summariseH2ZoneResult(
      fakeResult({ grid: { ...fakeResult().grid, maxConcentration: 2.8 } }),
    );
    expect(changed.inputsHash).not.toBe(a.inputsHash);
  });
});

describe('buildH2ZonePatch (summary write, no stage status)', () => {
  it('advances stage to max(9, prior), sends no stageStatuses, and writes the summary', () => {
    const touched = buildH2ZonePatch({
      h2ZoneResult: fakeResult(),
      priorStage: 5,
    });
    expect(touched.stage).toBe(9);
    expect(touched).not.toHaveProperty('stageStatuses');
    const written = touched.h2ZoneResult as H2ZoneSummary;
    expect('grid' in (written as object)).toBe(false);
    expect(written.maxConcentration).toBe(1.4);
    expect(typeof written.inputsHash).toBe('string');

    const complete = buildH2ZonePatch({
      h2ZoneResult: fakeResult(),
      priorStage: 10,
    });
    expect(complete.stage).toBe(10);
    expect(complete).not.toHaveProperty('stageStatuses');
  });
});
