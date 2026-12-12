/**
 * EBATT-BUGFIX-3317: deterministic presence of circuitBreakerTripping.
 * The normaliser fills a blank substation field from loadSummary's momentary
 * trip entries so field presence does not depend on sampling.
 */
import { describe, it, expect } from 'vitest';
import { normaliseExtractedParams } from '@/lib/project-documents/extraction-normalise';

const TRIP_LOAD_SUMMARY =
  'Standing load, continuous, 2500W, 8h; Breaker trip (10 breakers), momentary, 5A, 1min; Breaker close (10 breakers), momentary, 10A, 1min';
const EXPECTED_TRIPPING = 'Breaker trip (10 breakers), momentary, 5A, 1min';

describe('normaliseExtractedParams circuitBreakerTripping (#3317)', () => {
  it('(a) fills a missing substation field from the sole momentary trip entry', () => {
    const out = normaliseExtractedParams(
      { loadSummary: TRIP_LOAD_SUMMARY },
      'substation',
    );
    expect(out.circuitBreakerTripping).toBe(EXPECTED_TRIPPING);
  });

  it('(b) treats a whitespace-only field as blank and fills it', () => {
    const out = normaliseExtractedParams(
      { loadSummary: TRIP_LOAD_SUMMARY, circuitBreakerTripping: '  ' },
      'substation',
    );
    expect(out.circuitBreakerTripping).toBe(EXPECTED_TRIPPING);
  });

  it('(c) never rewrites a non-empty model value', () => {
    const modelValue = 'Trip coil 5 A at 108 V, 10 breakers';
    const out = normaliseExtractedParams(
      {
        loadSummary: 'Breaker trip (8 breakers), momentary, 4A, 1min',
        circuitBreakerTripping: modelValue,
      },
      'substation',
    );
    expect(out.circuitBreakerTripping).toBe(modelValue);
  });

  it('(d) leaves the field absent when loadSummary states no momentary trip entry', () => {
    const out = normaliseExtractedParams(
      {
        loadSummary:
          'Standing load, continuous, 2500W, 8h; Breaker close (10 breakers), momentary, 10A, 1min',
      },
      'substation',
    );
    expect(out).not.toHaveProperty('circuitBreakerTripping');
  });

  it('(e) does nothing for a non-substation type and nothing when projectType is omitted', () => {
    const input = { loadSummary: TRIP_LOAD_SUMMARY };
    const nonSubstation = normaliseExtractedParams(input, 'data_center');
    const noArgument = normaliseExtractedParams(input);
    expect(nonSubstation).not.toHaveProperty('circuitBreakerTripping');
    expect(noArgument).not.toHaveProperty('circuitBreakerTripping');
    expect(noArgument).toEqual({ ...input });
  });

  it('(f1) keeps the whole trip entries that fit within 150 characters', () => {
    const e1 = 'Breaker trip bank A, momentary, 5A, 1min, starts at 0 min, trip coil 108';
    const e2 = 'Breaker trip bank B, momentary, 5A, 1min, starts at 0 min, trip coil 108';
    const e3 = 'Breaker trip bank C, momentary, 5A, 1min, starts at 0 min, trip coil 108';
    const out = normaliseExtractedParams(
      { loadSummary: `${e1}; ${e2}; ${e3}` },
      'substation',
    );
    expect(out.circuitBreakerTripping).toBe(`${e1}; ${e2}`);
    expect(out.circuitBreakerTripping).toHaveLength(146);
  });

  it('(f2) truncates a single over-long trip entry to its first 150 characters', () => {
    const longEntry =
      'Breaker trip 10 breakers bank A, momentary, 5A, 1min, starts at 0 min, trip coil 108 V DC, verify at commissioning and record the measured trip current';
    const out = normaliseExtractedParams(
      { loadSummary: longEntry },
      'substation',
    );
    expect(longEntry).toHaveLength(151);
    expect(out.circuitBreakerTripping).toBe(longEntry.slice(0, 150));
    expect(out.circuitBreakerTripping).toHaveLength(150);
  });

  it('(g) returns a new object and never mutates its input', () => {
    const input: Record<string, unknown> = Object.freeze({
      loadSummary: TRIP_LOAD_SUMMARY,
      systemVoltage: 108,
    });
    const out = normaliseExtractedParams(input, 'substation');
    expect(out).not.toBe(input);
    expect(out.circuitBreakerTripping).toBe(EXPECTED_TRIPPING);
    expect(input).not.toHaveProperty('circuitBreakerTripping');
    expect(Object.keys(input)).toEqual(['loadSummary', 'systemVoltage']);
  });

  it('(h) keeps the EBATT-BUGFIX-3272 watts-to-amps and singleton-chemistry behaviour', () => {
    const out = normaliseExtractedParams({
      systemVoltage: 108,
      totalContinuousLoadWatts: 2500,
      totalContinuousLoad: 23.1,
      acceptableChemistries: ['VRLA'],
    });
    expect(out.totalContinuousLoad).toBe(23.15);
    expect(out).not.toHaveProperty('acceptableChemistries');
  });
});
