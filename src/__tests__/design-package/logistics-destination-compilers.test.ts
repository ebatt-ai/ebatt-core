/**
 * EBATT-653 — both design-package compilers must pass the stored logistics
 * destination through to `LogisticsReportPDF`'s `inputSummary`.
 *
 * T5–T9 pin `compilePackageBlob`; T7/T8/T9b pin `compileAndFilePackage`
 * (amendment A4 — it has no caller, F1, but both compilers are fixed).
 * T5/T7 are the red-before-green cases: on `main` the captured
 * `inputSummary.destinationCountry` is undefined.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { formatDutyRate } from '@/lib/logistics/hs-codes';
import type { WorkflowPackageData } from '@/lib/design-package/compiler';
import type { LogisticsReportProps } from '@/lib/reports/logistics-report-props';

type CapturedElement = { props: LogisticsReportProps };

let captured: CapturedElement[] = [];

/**
 * EBATT-661 T8: a shape a stored logistics step really has — `calculationInput`
 * (the executor's stored engine input) plus the result's own keys. Drops the
 * non-existent `hazmat.chemistry`, `containersNeeded`, `totalWeightKg` and
 * `landedCost.transportMode` keys the old fixture carried.
 */
function storedStep(destinationCountry: string | undefined, dutyRatePercent: number) {
  const calculationInput = {
    chemistry: 'LiFePO4',
    batteryWeightKg: 62.5,
    batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
    quantity: 40,
    palletType: 'EUR',
    transportMode: 'sea',
    originCountry: 'CN',
    ...(destinationCountry === undefined ? {} : { destinationCountry }),
  };
  return {
    hazmat: { unNumber: 'UN3480', properShippingName: 'Lithium ion batteries', hazardClass: '9' },
    containerization: { containersRequired: 2, totalBatteriesLoaded: 40 },
    landedCost: { dutyRatePercent },
    ...(destinationCountry === undefined ? {} : { destinationCountry }),
    calculationInput,
  };
}

function packageData(inputParams: Record<string, unknown>): WorkflowPackageData {
  return {
    workflowId: 'wf-653',
    projectType: 'substation',
    requirements: null,
    sizingResult: null,
    spatialResult: null,
    quoteRequestId: null,
    steps: [{ step: 'logistics', status: 'complete', input_params: inputParams }],
    availableItems: [{ type: 'logistics_report', available: true, label: 'Logistics Report' }],
  };
}

function capturedProps(): LogisticsReportProps {
  const found = captured.find((el) => el.props.inputSummary !== undefined);
  if (!found) throw new Error('no LogisticsReportPDF element was captured');
  return found.props;
}

/** The exact expression `LogisticsReportPDF` renders at LogisticsReportPDF.tsx:242. */
function dutyCell(props: LogisticsReportProps): string {
  const landedCost = props.result.landedCost;
  if (!landedCost) throw new Error('captured result has no landedCost');
  return formatDutyRate(landedCost.dutyRatePercent, props.inputSummary.destinationCountry);
}

beforeEach(() => {
  captured = [];
  vi.resetModules();

  vi.doMock('fflate', () => ({
    zipSync: vi.fn(() => new Uint8Array([0])),
    strToU8: (s: string) => new TextEncoder().encode(s),
  }));

  vi.doMock('@react-pdf/renderer', () => ({
    pdf: (el: CapturedElement) => {
      captured.push(el);
      return { toBlob: async () => new Blob(['pdf-bytes']) };
    },
  }));

  vi.doMock('@/components/tools/LogisticsReportPDF', () => ({
    default: () => null,
  }));

  vi.doMock('react', async () => {
    const actual = await vi.importActual<typeof import('react')>('react');
    return { ...actual, createElement: actual.createElement };
  });

  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('design-package compilers — logistics destination (EBATT-653)', () => {
  it('T5: compilePackageBlob passes an NZ destination through and drops the indicative label', async () => {
    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    await compilePackageBlob(packageData(storedStep('NZ', 0)), ['logistics_report']);

    const props = capturedProps();
    expect(props.inputSummary.destinationCountry).toBe('NZ');
    expect(dutyCell(props)).toBe('0%');
  });

  it('T6: compilePackageBlob passes an AU destination through and keeps the indicative label', async () => {
    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    await compilePackageBlob(packageData(storedStep('AU', 5)), ['logistics_report']);

    const props = capturedProps();
    expect(props.inputSummary.destinationCountry).toBe('AU');
    expect(dutyCell(props)).toBe('5% (indicative)');
  });

  it('T7: compileAndFilePackage passes an NZ destination through and drops the indicative label', async () => {
    const { compileAndFilePackage } = await import('@/lib/design-package/compiler-filing');

    await compileAndFilePackage(packageData(storedStep('NZ', 0)), ['logistics_report'], 'pkg-1');

    const props = capturedProps();
    expect(props.inputSummary.destinationCountry).toBe('NZ');
    expect(dutyCell(props)).toBe('0%');
  });

  it('T8: compileAndFilePackage passes an AU destination through and keeps the indicative label', async () => {
    const { compileAndFilePackage } = await import('@/lib/design-package/compiler-filing');

    await compileAndFilePackage(packageData(storedStep('AU', 5)), ['logistics_report'], 'pkg-1');

    const props = capturedProps();
    expect(props.inputSummary.destinationCountry).toBe('AU');
    expect(dutyCell(props)).toBe('5% (indicative)');
  });

  it('T9: compilePackageBlob keeps a pre-EBATT-653 step on the indicative label', async () => {
    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    await compilePackageBlob(packageData(storedStep(undefined, 0)), ['logistics_report']);

    const props = capturedProps();
    expect(props.inputSummary.destinationCountry).toBeUndefined();
    expect(dutyCell(props)).toBe('0% (indicative)');
  });

  it('T9b: compileAndFilePackage keeps a pre-EBATT-653 step on the indicative label', async () => {
    const { compileAndFilePackage } = await import('@/lib/design-package/compiler-filing');

    await expect(
      compileAndFilePackage(packageData(storedStep(undefined, 0)), ['logistics_report'], 'pkg-1'),
    ).resolves.toBeDefined();

    const props = capturedProps();
    expect(props.inputSummary.destinationCountry).toBeUndefined();
    expect(dutyCell(props)).toBe('0% (indicative)');
  });
});
