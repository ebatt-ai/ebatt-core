/**
 * EBATT-663 — both design-package compilers pass `buildContainerLoadingPlanInput`'s
 * output to `ContainerLoadingPlanPDF` (D1), for a new-shape and a legacy step.
 *
 * T8 pins `compilePackageBlob`; T9 pins the twin `compileAndFilePackage`
 * (EBATT-653 F1: it has no caller, but both branches are fixed together).
 * Mock precedent: logistics-destination-compilers.test.ts:79-113.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { WorkflowPackageData } from '@/lib/design-package/compiler';
import type { ContainerLoadingPlanProps } from '@/components/tools/ContainerLoadingPlanPDF';

type CapturedElement = { props: ContainerLoadingPlanProps };

let captured: CapturedElement[] = [];

function containerization() {
  return {
    containerType: '40ft_hc' as const,
    batteriesPerPallet: 24,
    stackingLevels: 3,
    palletsRequired: 2,
    containersRequired: 1,
    totalBatteriesLoaded: 40,
    volumeUtilizationPercent: 12.5,
    weightUtilizationPercent: 30,
    palletsPerContainer: 10,
    wastedCapacity: 4,
  };
}

/** A row the EBATT-661 executor writes, plus the EBATT-663 sibling flag block. */
function newShapeStep() {
  return {
    hazmat: { unNumber: 'UN3480', properShippingName: 'Lithium ion batteries', hazardClass: '9' },
    containerization: containerization(),
    destinationCountry: 'NZ',
    calculationInput: {
      chemistry: 'LiFePO4',
      batteryWeightKg: 62.5,
      batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
      quantity: 40,
      palletType: 'EUR',
      transportMode: 'sea',
      originCountry: 'CN',
      destinationCountry: 'NZ',
    },
    estimatedInputs: { weight: true, dimensions: true, quantity: true },
  };
}

/** A step stored before EBATT-661: only the result keys. */
function legacyStep() {
  return {
    hazmat: { unNumber: 'UN3480', properShippingName: 'Lithium ion batteries', hazardClass: '9' },
    containerization: containerization(),
    destinationCountry: 'NZ',
  };
}

function packageData(
  inputParams: Record<string, unknown>,
  requirements: Record<string, unknown> | null,
): WorkflowPackageData {
  return {
    workflowId: 'wf-663',
    projectType: 'substation',
    requirements,
    sizingResult: null,
    spatialResult: null,
    quoteRequestId: null,
    steps: [{ step: 'logistics', status: 'complete', input_params: inputParams }],
    availableItems: [
      { type: 'container_loading_plan', available: true, label: 'Container Loading Plan' },
    ],
  };
}

function capturedProps(): ContainerLoadingPlanProps {
  const found = captured.find((el) => el.props.batteryInfo !== undefined);
  if (!found) throw new Error('no ContainerLoadingPlanPDF element was captured');
  return found.props;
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

  vi.doMock('@/components/tools/ContainerLoadingPlanPDF', () => ({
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

describe('design-package compilers — container loading plan (EBATT-663)', () => {
  it('T8: compilePackageBlob passes the helper output for both step shapes', async () => {
    const { compilePackageBlob } = await import('@/lib/design-package/compiler');

    await compilePackageBlob(
      packageData(newShapeStep(), {
        projectName: 'Substation Alpha',
        batteryModel: 'PowerSafe SBS 190F',
        chemistry: 'VRLA',
        systemVoltage: 125,
      }),
      ['container_loading_plan'],
    );
    const fresh = capturedProps();
    expect(fresh.batteryInfo.chemistry).toBe('LiFePO4');
    expect(fresh.batteryInfo.weightKg).toBe(62.5);
    expect(fresh.batteryInfo.weightEstimated).toBe(true);
    expect(fresh.projectSummary.projectName).toBe('Substation Alpha');
    expect(fresh.projectSummary.quantity).toBe(40);
    expect(fresh.containerLayout?.containerType).toBe('40ft_hc');

    captured = [];
    await compilePackageBlob(packageData(legacyStep(), null), ['container_loading_plan']);
    const legacy = capturedProps();
    expect(legacy.batteryInfo.model).toBeUndefined();
    expect(legacy.batteryInfo.chemistry).toBeUndefined();
    expect(legacy.batteryInfo.dimensions).toBeUndefined();
    expect(legacy.batteryInfo.weightKg).toBeUndefined();
    expect(legacy.projectSummary.quantity).toBe(40);
    expect(legacy.containerLayout).toBeUndefined();
  });

  it('T9: compileAndFilePackage does the same for both step shapes', async () => {
    const { compileAndFilePackage } = await import('@/lib/design-package/compiler-filing');

    await compileAndFilePackage(
      packageData(newShapeStep(), {
        projectName: 'Substation Alpha',
        batteryModel: 'PowerSafe SBS 190F',
        chemistry: 'VRLA',
        systemVoltage: 125,
      }),
      ['container_loading_plan'],
      'pkg-663',
    );
    const fresh = capturedProps();
    expect(fresh.batteryInfo.chemistry).toBe('LiFePO4');
    expect(fresh.batteryInfo.weightKg).toBe(62.5);
    expect(fresh.batteryInfo.weightEstimated).toBe(true);
    expect(fresh.projectSummary.quantity).toBe(40);
    expect(fresh.containerLayout?.containerType).toBe('40ft_hc');

    captured = [];
    await compileAndFilePackage(packageData(legacyStep(), null), ['container_loading_plan'], 'pkg-663');
    const legacy = capturedProps();
    expect(legacy.batteryInfo.model).toBeUndefined();
    expect(legacy.batteryInfo.chemistry).toBeUndefined();
    expect(legacy.batteryInfo.dimensions).toBeUndefined();
    expect(legacy.batteryInfo.weightKg).toBeUndefined();
    expect(legacy.projectSummary.quantity).toBe(40);
    expect(legacy.containerLayout).toBeUndefined();
  });
});
