/**
 * EBATT-655 — country normalisation in the workflow logistics bridge.
 *
 * Covers T1–T10 and T13 from `docs/agent-comms/EBATT-655/SPEC.md` §5.
 * T11–T12 (step-executor storage) live in `workflow-optional-steps.test.ts`.
 *
 * Red-before-green note (spec §8, operator amendment A2): the cases marked
 * "regression pin" hold on the pre-change tree too. They guard the
 * pass-through boundary; they are not evidence that the change works.
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeCountryCode,
  mapWorkflowToLogisticsInput,
} from '@/lib/project-workflow/logistics-bridge';
import type { ProjectWorkflow } from '@/lib/project-workflow/schemas';

/** Helper: minimal workflow with a chemistry the mapper can normalise. */
function makeWorkflow(overrides: Partial<ProjectWorkflow> = {}): ProjectWorkflow {
  return {
    id: 'wf-1',
    userId: 'u-1',
    projectType: null,
    requirements: { chemistry: 'VRLA' },
    selectedBatteryId: null,
    selectedBatterySource: null,
    workflowState: 'executing',
    steps: [],
    sizingResult: null,
    spatialResult: null,
    quoteRequestId: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

describe('normalizeCountryCode', () => {
  it('T1 — supported codes pass through upper-cased', () => {
    expect(normalizeCountryCode('US')).toBe('US');
    expect(normalizeCountryCode('NZ')).toBe('NZ');
    expect(normalizeCountryCode('EU')).toBe('EU');
    expect(normalizeCountryCode('UK')).toBe('UK');
    expect(normalizeCountryCode('AE')).toBe('AE');
  });

  it('T2 — lower- and mixed-case codes normalise', () => {
    expect(normalizeCountryCode('nz')).toBe('NZ');
    expect(normalizeCountryCode('Nz')).toBe('NZ');
    expect(normalizeCountryCode('uk')).toBe('UK');
    expect(normalizeCountryCode('eu')).toBe('EU');
  });

  // T3 — every D1 alias pair, case-insensitive.
  it.each([
    ['New Zealand', 'NZ'],
    ['new zealand', 'NZ'],
    ['NEW ZEALAND', 'NZ'],
    ['Australia', 'AU'],
    ['United States', 'US'],
    ['USA', 'US'],
    ['United Kingdom', 'UK'],
    ['Great Britain', 'UK'],
    ['GB', 'UK'],
    ['China', 'CN'],
    ['Japan', 'JP'],
    ['South Korea', 'KR'],
    ['Korea', 'KR'],
    ['India', 'IN'],
    ['Singapore', 'SG'],
    ['United Arab Emirates', 'AE'],
    ['UAE', 'AE'],
    ['European Union', 'EU'],
  ])('T3 — maps the D1 alias %s to %s', (input, expected) => {
    expect(normalizeCountryCode(input)).toBe(expected);
  });

  it('T4 — trims surrounding whitespace before matching', () => {
    expect(normalizeCountryCode('  New Zealand ')).toBe('NZ');
    expect(normalizeCountryCode('\tnz\n')).toBe('NZ');
    expect(normalizeCountryCode(' United Kingdom ')).toBe('UK');
  });

  it('T5 — unknown values pass through after trimming only', () => {
    // Regression pins (A2): 'de'/'Freedonia' are unchanged on main.
    expect(normalizeCountryCode('Freedonia')).toBe('Freedonia');
    expect(normalizeCountryCode('de')).toBe('de');
    // New behaviour: the surrounding whitespace is trimmed.
    expect(normalizeCountryCode('  de  ')).toBe('de');
    // Regression pin (A2): an unsupported two-letter value is not upper-cased.
    expect(normalizeCountryCode('xx')).toBe('xx');
  });

  it('T6 — blank input stays blank', () => {
    // Regression pins (A2): same as the pre-change pass-through behaviour.
    expect(normalizeCountryCode('')).toBe('');
    expect(normalizeCountryCode('   ')).toBe('');
  });

  it('T10 — a code outside SUPPORTED_COUNTRIES is not mapped to a neighbour', () => {
    expect(normalizeCountryCode('gb')).toBe('UK'); // alias, new behaviour
    // Regression pins (A2): 'de' and 'BR' have no alias and no rate row.
    expect(normalizeCountryCode('de')).toBe('de');
    expect(normalizeCountryCode('BR')).toBe('BR');
  });

  it('T13 — prototype keys are not resolved through the alias table (A1)', () => {
    expect(normalizeCountryCode('constructor')).toBe('constructor');
    expect(typeof normalizeCountryCode('constructor')).toBe('string');
    expect(normalizeCountryCode('__proto__')).toBe('__proto__');
    expect(typeof normalizeCountryCode('__proto__')).toBe('string');
  });
});

describe('mapWorkflowToLogisticsInput country normalisation', () => {
  it('T7 — normalises both country arguments', () => {
    const wf = makeWorkflow();
    const result = mapWorkflowToLogisticsInput(wf, '  China ', 'New Zealand');
    expect(result).not.toBeNull();
    expect(result!.originCountry).toBe('CN');
    expect(result!.destinationCountry).toBe('NZ');
  });

  it('T8 — keeps absent and blank arguments absent', () => {
    const wf = makeWorkflow();

    const blank = mapWorkflowToLogisticsInput(wf, '', '   ');
    expect(blank!.originCountry).toBeUndefined();
    expect(blank!.destinationCountry).toBeUndefined();

    const absent = mapWorkflowToLogisticsInput(wf, undefined, undefined);
    expect(absent!.originCountry).toBeUndefined();
    expect(absent!.destinationCountry).toBeUndefined();
  });

  it('T9 — passes unknown values through unchanged', () => {
    // Regression pin (A2): true on main, guards the pass-through boundary.
    const wf = makeWorkflow();
    const result = mapWorkflowToLogisticsInput(wf, 'de', 'Freedonia');
    expect(result!.originCountry).toBe('de');
    expect(result!.destinationCountry).toBe('Freedonia');
  });
});
