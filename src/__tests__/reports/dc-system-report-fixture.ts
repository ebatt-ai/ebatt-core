/**
 * EBATT-429 Sprint 3 — props fixture and DERIVED content oracle for
 * `DcSystemConfigReportPDF`.
 *
 * Split out of `./report-surfaces-fixtures` purely for
 * `.claude/rules/quality-gates.md`'s 300-line cap: `DcSystemReportProps` needs a
 * whole `DcCatalogSystemInput` catalog row per recommendation card, so the three
 * surfaces' fixtures did not fit in one file. Same one-file-per-surface shape
 * Sprint 2 used for `./ieee485-record-fixture`. The shared `ExpectedSection`
 * type and the `rowStrings` helper stay in `./report-surfaces-fixtures`, which
 * this file imports — there is one definition of each, not two.
 *
 * Expectations are DERIVED: every string comes from calling the very builder the
 * document renders from (`buildRequirementRows`, `buildRecommendationFields`,
 * `buildDesignInputFields`), so a section that renders as a bare heading fails
 * here. See `./report-surfaces-fixtures`' docblock for what these oracles do and
 * do not prove.
 */
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { DcCatalogSystemInput } from '@/lib/calculations/shared/dc-system-types';
import type { DcRecommendedSystemPayload, DcRecommendOptionPayload } from '@/lib/dc-systems/types';
import type { DcSystemReportProps } from '@/lib/dc-systems/dc-persistence';
import DcSystemConfigReportPDF, {
  buildRequirementRows,
  buildDesignInputFields,
  buildRecommendationFields,
  PRICING_DISCLAIMER,
} from '@/components/tools/DcSystemConfigReportPDF';
import type { ExpectedSection } from './report-surfaces-fixtures';
import { rowStrings } from './report-surfaces-fixtures';

const DC_CATALOG_SYSTEM: DcCatalogSystemInput = {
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

function makeRecommendation(
  overrides: Partial<DcRecommendedSystemPayload> = {},
): DcRecommendedSystemPayload {
  return {
    system: DC_CATALOG_SYSTEM,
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
    ...overrides,
  };
}

/**
 * BOTH cards populated, unlike `producer-dispatch-dcsc.test.ts`'s fixture which
 * nulls `smallest` to exercise the null guard. This oracle is about content
 * COMPLETENESS, so it needs the branch that renders the most. The cheapest card
 * states a rating basis and the smallest does not, so both branches of the basis
 * field render (EBATT-729).
 */
export function makeDcSystemProps(
  overrides: Partial<DcSystemReportProps> = {},
): DcSystemReportProps {
  return {
    metadata: {
      title: 'DC System Configuration',
      reportType: 'dc_system_configuration',
      generatedAt: '2026-08-20',
      projectName: 'Northwind DC Plant',
      engineerName: 'Test Engineer',
      reportId: 'DCSC-1',
    } satisfies SharedReportMetadata,
    requirement: {
      batteryAgingFactor: 1.25,
      capacityRatingFactor: 1.1,
      batteryTemperatureCorrectionFactor: 1.04,
      totalLoadWatts: 500,
      totalEnergyDemandWh: 4000,
      designEnergyDemandWh: 5000,
      optimumBatteryCapacityAh: 200,
      continuousLoadCurrentA: 10.4,
      optimumChargerContinuousRatingA: 25,
    },
    cheapest: makeRecommendation({ ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 } }),
    smallest: makeRecommendation({
      system: { ...DC_CATALOG_SYSTEM, vendorDescription: 'Acme Compact 48V' },
      estimatedLandedCost: 13750,
    }),
    input: {
      nominalBatteryVoltage: 48,
      depthOfDischargePercent: 80,
      futureGrowthContingencyPercent: 10,
      designMarginPercent: 15,
      rechargeRatePercent: 20,
    },
    pro: false,
    ...overrides,
  };
}

/**
 * EBATT-462 Sprint 5a — the shipped −5 °C sub-floor notice, verbatim from
 * `temperatureCorrectionNoticeFor` (`server/dc-system/tables.ts:165-173`).
 *
 * A LITERAL, because that module carries `import 'server-only'`. The copy is
 * pinned against the real function in `./report-surfaces-content.test.ts`, so it
 * cannot drift silently — a fixture copy with no binding to its engine is
 * exactly the drift this spec exists to stop.
 */
export const SUB_FLOOR_NOTICE =
  'Battery temperature -5 °C is below 4.4 °C, the lowest temperature in ' +
  'IEEE 485-2020 Table 1. The correction factor is clamped to the table\'s ' +
  'floor value and is NOT an IEEE 485 conformant value; below this limit the ' +
  'standard defers to the battery manufacturer. Consult the manufacturer for ' +
  'this design.';

/**
 * The sub-floor case: a −5 °C design, clamped to Table 1's floor (1.3) and
 * carrying the disclosure. Built on `makeDcSystemProps` so every other field
 * stays identical and the only variable is the notice — `makeDcSystemProps`
 * itself is left WITHOUT `warnings`, so it keeps exercising the no-notice path.
 */
export function makeDcSystemPropsWithSubFloorNotice(): DcSystemReportProps {
  const base = makeDcSystemProps();
  return {
    ...base,
    requirement: {
      ...base.requirement,
      batteryTemperatureCorrectionFactor: 1.3,
      warnings: [SUB_FLOOR_NOTICE],
    },
  };
}

export function dcSystemDocument(
  props: DcSystemReportProps,
): React.ReactElement<DocumentProps> {
  return React.createElement(
    DcSystemConfigReportPDF,
    props,
  ) as React.ReactElement<DocumentProps>;
}

export function expectedDcSystemStrings(props: DcSystemReportProps): ExpectedSection[] {
  const { requirement, input, cheapest, smallest, metadata } = props;
  // The fixture's own generatedAt is always a parseable date, so this equals reportClock's
  // finite branch; the document computes it the same way (DcSystemConfigReportPDF reportClock).
  const asOf = new Date(metadata.generatedAt);
  const recs: DcRecommendOptionPayload[] = [cheapest, smallest].filter((rec) => rec !== null);
  const cardStrings = recs.flatMap((rec) =>
    buildRecommendationFields(rec, asOf).flatMap((f) => [f.label, f.value]),
  );
  return [
    {
      section: 'Sizing Requirement',
      strings: [
        ...rowStrings(buildRequirementRows(requirement), 'metric'),
        // EBATT-462 Sprint 5a. Derived from the same props the document renders
        // from, so a fixture with no notice expects none and one with a notice
        // demands it — neither is hand-listed.
        ...(requirement.warnings ?? []),
      ],
    },
    {
      section: 'Recommended Systems',
      strings: [...cardStrings, PRICING_DISCLAIMER],
    },
    {
      section: 'Design Inputs',
      strings: buildDesignInputFields(input).flatMap((f) => [f.label, f.value]),
    },
  ];
}
