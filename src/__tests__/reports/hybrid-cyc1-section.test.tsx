/**
 * EBATT-952 Sprint 4 — the CYC-1 page in the hybrid simulation report.
 *
 * Every projection here comes from the REAL `sizeQuickDesignBattery` / `sizeRaps`
 * behind a stubbed `server-only`; nothing hand-builds a sizing result except the
 * provisional/not-checked overlay, which only demonstrates the section prints
 * what the result carries.
 */
// @vitest-environment node
import React from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({})); // MUST precede the server-only imports

import {
  buildQuickDesignCycBody,
  sizeQuickDesignBattery,
  type QuickDesignCycOptions,
} from '@/lib/hybrid-calculator/auto-sizer/cyc-battery';
import {
  buildScenarioBases,
  type QuickDesignScenarioBasis,
} from '@/lib/hybrid-calculator/auto-sizer/scenario-bases';
import type {
  QuickDesignBatterySizing,
  QuickDesignInput,
} from '@/lib/hybrid-calculator/auto-sizer/types';
import { sizeRaps } from '@/lib/calculations/server/raps/size-raps';
import { RENDER_TIMEOUT_MS, renderText, renderPageTexts } from './pdf-render-harness';
import {
  HYBRID_TOPOLOGY_ID,
  hybridFormState,
  hybridReportDocument,
} from './hybrid-report-fixture';

const LOCATION = { latitude: -1.29, longitude: 36.82, country: 'KE' };
const DESIGN_MARGIN_NOTE =
  'No design margin applied (ADR-078: none by default; enter designMargin to add one).';

function makeInput(overrides: Partial<QuickDesignInput> = {}): QuickDesignInput {
  return {
    applicationId: 'telecom',
    size: 'medium',
    location: LOCATION,
    autonomyHours: 12,
    budgetPreference: 'balanced',
    ...overrides,
  };
}

function balancedBasis(): QuickDesignScenarioBasis {
  return buildScenarioBases(makeInput()).bases[1];
}

const LITHIUM_OPTIONS: QuickDesignCycOptions = {
  chemistry: 'lithium',
  cycling: {
    maxDepthOfDischarge: 0.6,
    dailyDepthOfDischargeLimit: 0.6,
    cycleLife: {
      cycles: 4000,
      rateC: 1,
      temperatureC: 25,
      depthOfDischarge: 0.8,
      endOfHealthFraction: 0.8,
    },
    designLifeYears: 10,
  },
};

const LEAD_ACID_OPTIONS: QuickDesignCycOptions = {
  chemistry: 'vrla',
  cycling: {
    maxDepthOfDischarge: 0.5,
    dailyDepthOfDischargeLimit: 0.5,
    ratedAh100h: 1200,
  },
};

function withSizing(battery: QuickDesignBatterySizing): React.ReactElement<DocumentProps> {
  return hybridReportDocument({
    formState: { ...hybridFormState(), cyclingSizing: battery },
  });
}

describe('EBATT-952 CYC-1 report page', () => {
  it(
    'renders one extra page whose every figure comes from the real CYC-1 result',
    async () => {
      const battery = sizeQuickDesignBattery(balancedBasis(), LITHIUM_OPTIONS);
      const element = withSizing(battery);
      const text = await renderText(element);
      const pages = await renderPageTexts(element);

      expect(pages).toHaveLength(5);
      for (const expected of [
        'CYC-1',
        'AS/NZS 4509.2:2010',
        '3.4.7.3',
        '3.4.7.5',
        '12 h requested',
        '0.60 (entered)',
        'cycle life: design life 10 years requires 3650 cycles',
        DESIGN_MARGIN_NOTE,
      ]) {
        expect(text, `missing ${JSON.stringify(expected)}`).toContain(expected);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'keeps the four-page default and prints no CYC-1 text without a carried sizing',
    async () => {
      const element = hybridReportDocument();
      const text = await renderText(element);
      const pages = await renderPageTexts(element);

      expect(pages).toHaveLength(4);
      expect(text).not.toContain('CYC-1');
      expect(text).not.toContain('Battery sizing —');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'prints the lead-acid chemistry and 100 h basis, and LFP as not applicable',
    async () => {
      const leadAcid = sizeQuickDesignBattery(balancedBasis(), LEAD_ACID_OPTIONS);
      const leadAcidText = await renderText(withSizing(leadAcid));
      for (const expected of [
        'Lead-acid (VRLA)',
        '1200 Ah at 100 h',
        'Parallel strings',
        '3.4.7.3',
        '3.4.7.5',
      ]) {
        expect(leadAcidText, `VRLA render missing ${JSON.stringify(expected)}`).toContain(
          expected,
        );
      }
      expect(leadAcid.cycling?.parallelStrings).not.toBeNull();

      const lithium = sizeQuickDesignBattery(balancedBasis(), LITHIUM_OPTIONS);
      const lithiumText = await renderText(withSizing(lithium));
      expect(lithiumText).toContain('not applicable (LFP)');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'prints a Provisional sentence and every Not checked item when the result carries them',
    async () => {
      const battery = sizeQuickDesignBattery(balancedBasis(), LITHIUM_OPTIONS);
      const result = battery.cycling;
      expect(result).toBeDefined();
      expect(result?.provisional).not.toBeNull();

      const provisionalText = await renderText(withSizing(battery));
      expect(provisionalText).toContain('Provisional');
      expect(provisionalText).toContain(String(result?.provisional));

      const withItems: QuickDesignBatterySizing = {
        ...battery,
        cycling: {
          ...result!,
          provisional: null,
          notChecked: ['surge', 'temperature derating'],
        },
      };
      const itemsText = await renderText(withSizing(withItems));
      expect(itemsText).not.toContain('Provisional');
      expect(itemsText).toContain('Not checked');
      expect(itemsText).toContain('surge; temperature derating');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'prints an entered design margin as 0.10 (entered) and no default-margin note',
    async () => {
      const basis = balancedBasis();
      const options: QuickDesignCycOptions = {
        chemistry: 'lithium',
        cycling: {
          maxDepthOfDischarge: 0.6,
          dailyDepthOfDischargeLimit: 0.6,
        },
      };
      const projection = sizeQuickDesignBattery(basis, options);
      const margined = sizeRaps({
        ...buildQuickDesignCycBody(basis, options),
        designMargin: 0.1,
      });
      const battery: QuickDesignBatterySizing = {
        ...projection,
        designMarginNote: margined.working.designMarginNote ?? null,
        cycling: margined,
      };

      const text = await renderText(withSizing(battery));
      expect(text).toContain('0.10 (entered)');
      expect(text).not.toContain(DESIGN_MARGIN_NOTE);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'keeps the cover date from reportDateLabel and introduces no new date',
    async () => {
      const battery = sizeQuickDesignBattery(balancedBasis(), LITHIUM_OPTIONS);
      const text = await renderText(withSizing(battery));
      expect(text).toContain('Generated:');
      expect(text).toContain(`Simulation ID: EBATT-429-SIM-0001`);
      expect(HYBRID_TOPOLOGY_ID).toBe(4);
    },
    RENDER_TIMEOUT_MS,
  );
});
