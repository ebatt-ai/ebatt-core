/**
 * #756 — the design-package compiler's neutral fallbacks.
 *
 * `buildComplianceCertProps` rebuilds Calculation Record props from a stored
 * `sizing_result_json` record. Two defaults were wrong for a record that lacks the
 * field: `temperatureFactors.Kt` fell back to `worstCaseKt` (the §6.4.3 capacity
 * rating factor, a different quantity from the §6.3.2 temperature correction) and
 * `capacityFactors.tempMarginAdjustment` fell back to 0 although the engine defines
 * it as `1 + 0.05 × tempDeviation` (neutral 1). A legacy record now gets 1 for both,
 * plus the operator-amendment-1 advisory; a full record is unchanged.
 *
 * The compiler is imported dynamically (the house pattern at
 * `src/__tests__/reports/ieee485-maxdod-convention.test.ts:88-90`): it pulls in
 * `@react-pdf/renderer` + `fflate`.
 *
 * Not asserted here: the rendered Calculation Record. These cases assert the builder
 * output and the row builders the component would print. The throw that used to make
 * every rendered record fail (`result.worstCaseKt.toFixed(4)` on a builder result with
 * no such field) was #1987; `calculation-record-render.test.ts` now renders the real
 * component for both a full and a legacy record.
 */
import { describe, it, expect } from 'vitest';
import {
  buildAssumptionsRows,
  buildSystemParamsRows,
} from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';
import { IEEE485_KT_BASIS_LABEL } from '@/lib/calculations/shared/constants-public';
import type { IEEE485Result } from '@/lib/calculations/shared/types';

const loadCompiler = () => import('@/lib/design-package/compiler');

type CertCalcs = IEEE485ComplianceCertProps['calculations'];

/** The builder's `calculations` type lacks `finalCapacity`; cast as compiler.tsx:294 does. */
const asCalcs = (props: { calculations: unknown }): CertCalcs =>
  props.calculations as CertCalcs;

const LEGACY_SIZING = {
  worstCaseKt: 0.85,
  requiredCellCapacity: 180,
  warnings: ['stored advisory'],
};

describe('buildComplianceCertProps — #756 neutral fallbacks', () => {
  it('defaults tempMarginAdjustment to 1 when the stored record lacks it', async () => {
    const { buildComplianceCertProps } = await loadCompiler();

    const props = buildComplianceCertProps({ temperatureFactor: 1.11 }, null);

    expect(props.calculations.capacityFactors.tempMarginAdjustment).toBe(1);
  });

  it('keeps a stored tempMarginAdjustment of 1.05', async () => {
    const { buildComplianceCertProps } = await loadCompiler();

    const props = buildComplianceCertProps(
      { temperatureFactor: 1.11, tempMarginAdjustment: 1.05 },
      null,
    );

    expect(props.calculations.capacityFactors.tempMarginAdjustment).toBe(1.05);
  });

  it('defaults both fields to 1 and appends the advisory for a legacy record carrying only worstCaseKt', async () => {
    const { buildComplianceCertProps, TEMPERATURE_FACTOR_FALLBACK_WARNING } =
      await loadCompiler();

    const props = buildComplianceCertProps(LEGACY_SIZING, null);

    expect(props.calculations.temperatureFactors.Kt).toBe(1);
    expect(props.calculations.temperatureFactors.Kt).not.toBe(0.85);
    expect(props.calculations.capacityFactors.tempMarginAdjustment).toBe(1);
    // Append, not replace: stored advisories survive.
    expect(props.ieee485Result.warnings).toEqual([
      'stored advisory',
      TEMPERATURE_FACTOR_FALLBACK_WARNING,
    ]);
  });

  it('pins the advisory wording exactly (operator amendment 1)', async () => {
    const { TEMPERATURE_FACTOR_FALLBACK_WARNING } = await loadCompiler();

    expect(TEMPERATURE_FACTOR_FALLBACK_WARNING).toBe(
      'Temperature correction factor not recorded in the stored sizing result; 1.0000 (the 25 °C value) is shown in its place.',
    );
  });

  it('leaves a full record unchanged', async () => {
    const { buildComplianceCertProps, TEMPERATURE_FACTOR_FALLBACK_WARNING } =
      await loadCompiler();

    const props = buildComplianceCertProps(
      {
        temperatureFactor: 1.11,
        worstCaseKt: 1.052,
        tempMarginAdjustment: 1.05,
        designMargin: 1.15,
        agingFactor: 1.25,
        warnings: [],
      },
      null,
    );

    expect(props.calculations.temperatureFactors.Kt).toBe(1.11);
    expect(props.calculations.capacityFactors.tempMarginAdjustment).toBe(1.05);
    expect(props.calculations.capacityFactors.effectiveAgingFactor).toBe(1.25);
    expect(props.calculations.capacityFactors.totalMargin).toBe(1.15);
    expect(props.ieee485Result.temperatureFactor).toBe(1.11);
    expect(props.ieee485Result.warnings).not.toContain(
      TEMPERATURE_FACTOR_FALLBACK_WARNING,
    );
  });

  it('prints 1.0000 in both Calculation Record temperature-correction rows for the legacy record', async () => {
    const { buildComplianceCertProps } = await loadCompiler();

    const props = buildComplianceCertProps(LEGACY_SIZING, null);
    const result = props.ieee485Result as unknown as IEEE485Result; // compiler.tsx:295's cast

    const systemRows = buildSystemParamsRows(props.batterySpecs, asCalcs(props), result);
    const assumptionRows = buildAssumptionsRows(props.batterySpecs, asCalcs(props), result);

    const ktRow = systemRows.find((row) => row.parameter === IEEE485_KT_BASIS_LABEL);
    const tempRow = assumptionRows.find(
      (row) => row.parameter === 'Temperature Correction Factor (§6.3.2)',
    );

    expect(ktRow?.value).toBe('1.0000');
    expect(tempRow?.value).toBe('1.0000');
  });
});
