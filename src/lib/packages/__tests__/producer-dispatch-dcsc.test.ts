/**
 * Unit tests for the EBATT-330 Sprint-3 DCSC_REPORT producer.
 *
 * `@react-pdf/renderer`'s `pdf()` is mocked (same idiom as producer-dispatch.test.ts)
 * so the producer resolves without a real render. Because the mock never emits a
 * real `%PDF` header, the honest unit assertions here are: registration
 * (hasProducerForDocType / SUPPORTED_DOC_TYPES length), non-empty bytes + element
 * identity + `pro` threading, and the watermark conditional via a direct FC call.
 * The real `%PDF`/compiled-bundle proof is the Tester's opennext build + bundle
 * grep this sprint, and the Sprint-4 §8.A runtime acceptance (RA-2). (Plan D-3.)
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DcSystemNumericOutputs } from '@/lib/calculations/shared/dc-system-types';
import type { DcCatalogSystemInput } from '@/lib/calculations/shared/dc-system-types';
import type { DcRecommendedSystemPayload } from '@/lib/dc-systems/types';
import type { DcSystemReportProps } from '@/lib/dc-systems/dc-persistence';
import type { SharedReportMetadata } from '@/lib/reports/types';

const toBlobMock = vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])]));
const pdfMock = vi.fn((_element: unknown) => ({ toBlob: toBlobMock }));

vi.mock('@react-pdf/renderer', () => ({
  pdf: (element: unknown) => pdfMock(element),
  Document: () => null,
  Page: () => null,
  Text: () => null,
  View: () => null,
  StyleSheet: { create: (s: unknown) => s },
  Font: { register: () => undefined },
  Image: () => null,
  PDFDownloadLink: () => null,
  Svg: () => null,
  Line: () => null,
  G: () => null,
}));

import {
  producePDFForDocType,
  hasProducerForDocType,
  SUPPORTED_DOC_TYPES,
} from '@/lib/packages/producer-dispatch';
import DcSystemConfigReportPDF from '@/components/tools/DcSystemConfigReportPDF';
import { Watermark } from '@/lib/pdf/watermark';

const baseInput = {
  pro: false,
  project: { name: 'Demo', code: 'DEMO', id: 'p1' },
  user: { name: 'A', email: 'a@example.com' },
};

const metadata: SharedReportMetadata = {
  title: 'DC System Configuration',
  reportType: 'dc_system_configuration',
  generatedAt: '2026-07-19',
  projectName: 'Demo Project',
  engineerName: 'Test Engineer',
  reportId: 'DCSC-1',
};

const requirement: DcSystemNumericOutputs = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 500,
  totalEnergyDemandWh: 4000,
  designEnergyDemandWh: 5000,
  optimumBatteryCapacityAh: 200,
  continuousLoadCurrentA: 10,
  optimumChargerContinuousRatingA: 25,
};

const system: DcCatalogSystemInput = {
  id: 1,
  batteryVoltage: 48,
  chargerAmps: 30,
  batteryCapacityAmpHours: 200,
  chargerEnclosureHeightMm: 600,
  chargerEnclosureWidthMm: 400,
  chargerEnclosureDepthMm: 300,
  chargerEnclosureDescription: 'Charger cabinet',
  batteryEnclosureHeightMm: 700,
  batteryEnclosureWidthMm: 500,
  batteryEnclosureDepthMm: 400,
  batteryEnclosureDescription: 'Battery cabinet',
  chargerInputSupply: 230,
  chargerInputMcbPolesCount: 2,
  chargerInputMcbPolesRating: 16,
  vendorDescription: 'Acme DC System 48V',
  countryOfOrigin: 'Singapore',
  originLatitudeDeg: 1.34,
  originLongitudeDeg: 103.94,
  totalPrice: 12000,
  currencyType: 'USD',
};

const cheapest: DcRecommendedSystemPayload = {
  system,
  surplusChargingCapacity: 5,
  surplusBatteryCapacity: 10,
  typicalHeatLoadW: 100,
  footprintSqMm: 200000,
  genericSystemId: 'GEN-1',
  landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1,
  estimatedLandedCost: 12500,
  landedCostCurrency: 'USD',
  reviewStatus: 'verified',
  dataVintage: '2019-2020',
  priceIndicative: true,
};

const props: DcSystemReportProps = {
  metadata,
  requirement,
  cheapest,
  // exercise the null-guard branch on the smallest card
  smallest: null,
  input: {
    nominalBatteryVoltage: 48,
    depthOfDischargePercent: 80,
    futureGrowthContingencyPercent: 10,
    designMarginPercent: 15,
    // exercise the '' → '—' coercion
    rechargeRatePercent: '',
  },
  pro: false,
};

/** Recursively search a React element tree for a node whose `type` is `target`. */
function containsType(node: unknown, target: unknown): boolean {
  if (Array.isArray(node)) return node.some((n) => containsType(n, target));
  if (!node || typeof node !== 'object') return false;
  const el = node as { type?: unknown; props?: { children?: unknown } };
  if (el.type === target) return true;
  return containsType(el.props?.children, target);
}

type RenderedElement = { type: unknown; props: Record<string, unknown> };

function lastElement(): RenderedElement {
  expect(pdfMock).toHaveBeenCalled();
  const args = pdfMock.mock.calls[pdfMock.mock.calls.length - 1];
  return args[0] as RenderedElement;
}

beforeEach(() => {
  pdfMock.mockClear();
  toBlobMock.mockClear();
});

describe('EBATT-330 Sprint 3 — DCSC_REPORT producer', () => {
  it('registers a producer for DCSC_REPORT', () => {
    expect(hasProducerForDocType('DCSC_REPORT')).toBe(true);
  });

  it('adds DCSC_REPORT to SUPPORTED_DOC_TYPES (length 18)', () => {
    expect(SUPPORTED_DOC_TYPES).toContain('DCSC_REPORT');
    expect(SUPPORTED_DOC_TYPES.length).toBe(18);
  });

  it('renders DcSystemConfigReportPDF with pro threaded through, non-empty bytes', async () => {
    const bytes = await producePDFForDocType({
      ...baseInput,
      docType: 'DCSC_REPORT',
      sourceState: props,
    });
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(bytes.length).toBeGreaterThan(0);
    const el = lastElement();
    expect(el.type).toBe(DcSystemConfigReportPDF);
    expect(el.props.pro).toBe(false);
  });

  it('renders the DRAFT watermark when pro=false and omits it when pro=true', () => {
    const call = DcSystemConfigReportPDF as unknown as (
      p: DcSystemReportProps,
    ) => React.ReactElement;
    expect(containsType(call({ ...props, pro: false }), Watermark)).toBe(true);
    expect(containsType(call({ ...props, pro: true }), Watermark)).toBe(false);
  });
});
