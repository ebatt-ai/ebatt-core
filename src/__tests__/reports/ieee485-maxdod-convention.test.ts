/**
 * EBATT-440 Sprint 3 — `maxDOD` carries the FRACTION convention everywhere.
 *
 * WHAT THIS GUARDS. `batterySpecs.maxDOD` is a fraction in every production
 * source of truth (`constants-public.ts` BATTERY_SPECS_DISPLAY and
 * `server/tables/battery-specs.ts` BATTERY_SPECS, both 0.7 / 0.8 / 0.9 / 0.85).
 * `IEEE485PDFReport.tsx` renders it as `(batterySpecs.maxDOD * 100).toFixed(0)`
 * followed by a literal `%`, so a producer holding the PERCENTAGE convention
 * renders "8000%". Four sites in this repo held `maxDOD: 80` before this sprint.
 *
 * WHY THE BOUNDS COME FROM THE PRODUCTION CONSTANTS AND NEVER FROM A FIXTURE.
 * A fixture-derived bound would have pinned whatever convention the fixture
 * happened to hold — and `ieee485-pdf-report-fixture.ts` itself held the wrong
 * one. Cases 1 and 2 read the two real tables directly.
 *
 * NAMES. `BATTERY_SPECS_DISPLAY` is the client-safe display subset
 * (`constants-public.ts`); `BATTERY_SPECS` is the separately-named server
 * engineering table (`server/tables/battery-specs.ts`). The calculators'
 * `BATTERY_SPECS` identifier is an import ALIAS of the former — importing the
 * name `BATTERY_SPECS` from `constants-public` would not compile.
 */
import { describe, it, expect, vi } from 'vitest';

// `server/tables/battery-specs.ts` carries `import "server-only"`, which throws
// outside a react-server condition. MUST precede the import below.
// Precedent: ieee485-characterization.test.ts:25 (10+ sites repo-wide).
vi.mock('server-only', () => ({}));

import { BATTERY_SPECS_DISPLAY } from '@/lib/calculations/shared/constants-public';
import { BATTERY_SPECS } from '@/lib/calculations/server/tables/battery-specs';
import { ieee485Document } from './ieee485-pdf-report-fixture';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';

/** A DOD limit expressed as a fraction of nameplate capacity. 80 is not one. */
const isFraction = (v: number): boolean => v > 0 && v <= 1;

/**
 * The three render arms below are separate `it()`s ON PURPOSE, sharing ONE
 * render. A prior review finding on this spec (Sprint 2) was that an arm was
 * never independently observed RED because an earlier `expect` in the same
 * `it()` short-circuited it — an unobserved arm is not evidence. Split arms each
 * fail on their own; the memo keeps that costing one render, not three.
 */
let renderPromise: Promise<string> | null = null;
const reportText = (): Promise<string> => {
  renderPromise ??= renderText(ieee485Document({ loadCount: 4 }));
  return renderPromise;
};

describe('EBATT-440 Sprint 3 — maxDOD unit convention', () => {
  it('BATTERY_SPECS_DISPLAY carries every maxDOD as a fraction', () => {
    // Non-vacuity first: a `forEach` over an empty record asserts nothing.
    const keys = Object.keys(BATTERY_SPECS_DISPLAY);
    expect(keys.length).toBeGreaterThanOrEqual(4);

    for (const key of keys) {
      const { maxDOD } = BATTERY_SPECS_DISPLAY[key];
      expect(
        isFraction(maxDOD),
        `BATTERY_SPECS_DISPLAY.${key}.maxDOD is ${maxDOD}, not a fraction`,
      ).toBe(true);
    }
  });

  it('the server BATTERY_SPECS table agrees with the display subset, chemistry for chemistry', () => {
    const serverKeys = Object.keys(BATTERY_SPECS);
    const shared = serverKeys.filter((k) => k in BATTERY_SPECS_DISPLAY);
    // Non-vacuity: a rename on either side must not silently empty the loop.
    expect(shared.length).toBeGreaterThanOrEqual(4);

    for (const key of serverKeys) {
      const { maxDOD } = BATTERY_SPECS[key as keyof typeof BATTERY_SPECS];
      expect(
        isFraction(maxDOD),
        `BATTERY_SPECS.${key}.maxDOD is ${maxDOD}, not a fraction`,
      ).toBe(true);
    }

    for (const key of shared) {
      expect(
        BATTERY_SPECS[key as keyof typeof BATTERY_SPECS].maxDOD,
        `BATTERY_SPECS.${key}.maxDOD disagrees with BATTERY_SPECS_DISPLAY.${key}.maxDOD`,
      ).toBe(BATTERY_SPECS_DISPLAY[key].maxDOD);
    }
  });

  it('buildComplianceCertProps emits a fractional maxDOD sourced from the chemistry table', async () => {
    // Dynamic import matches the house pattern for this module
    // (design-package.test.ts:133) — it pulls in @react-pdf/renderer + fflate.
    const { buildComplianceCertProps } = await import('@/lib/design-package/compiler');

    const props = buildComplianceCertProps({}, { chemistry: 'vrla' });

    expect(isFraction(props.batterySpecs.maxDOD)).toBe(true);
    // EBATT-440 D-440-S3-1: this call site defaults `batteryType` to 'vrla', so
    // the right value is VRLA's own 0.7 — not a flat 0.8, which would swap an
    // obvious 8000% for a plausible-but-wrong 80% on a procurement document.
    expect(props.batterySpecs.maxDOD).toBe(BATTERY_SPECS_DISPLAY.vrla.maxDOD);
  });

  it(
    'renders the System Configuration DOD line at all (non-vacuity for the two arms below)',
    async () => {
      // Without this, both arms below pass trivially over an extract that never
      // contained the section — the absence arm especially.
      expect(await reportText()).toContain('Maximum Depth of Discharge');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders the DOD as 80%, label-anchored',
    async () => {
      // Anchored on the label so another rendered percentage cannot satisfy it
      // (this fixture also renders `138%` and a static `82%`). Measured: the
      // extractor returns the label and the value in one merged run.
      expect(await reportText()).toMatch(/Maximum Depth of Discharge:\s*80%/);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'never renders 8000% — the percentage-convention signature',
    async () => {
      expect(await reportText()).not.toContain('8000%');
    },
    RENDER_TIMEOUT_MS,
  );
});
