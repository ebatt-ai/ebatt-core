import React from "react";
import type { DcConfiguratorFormState } from "@/lib/dc-systems/configurator-form";
import {
  DC_CATALOG_VOLTAGES,
  DC_DOD_PRESETS,
  DC_TEMPERATURE_DEGREES_C,
} from "@/lib/dc-systems/configurator-form";
import { DC_DELIVERY_LOCATIONS } from "@/lib/dc-systems/delivery-locations";
import { Select } from "@/components/ui/Select";
import { NumberInput } from "@/components/ui/NumberInput";

/**
 * Environment & margin inputs (EBATT-305 Sprint 3, spec §4.3) — section 2
 * of the wizard. Pure controlled form: all state lives with the parent;
 * every edit calls onChange(patch). Select is string-valued, so the numeric
 * vocabularies convert String(state) → option value and Number(v) back at
 * this boundary (plan D1) — safe because every option originates from a
 * finite numeric vocabulary, never free text.
 */
interface DcEnvironmentFormProps {
  state: DcConfiguratorFormState;
  onChange: (patch: Partial<DcConfiguratorFormState>) => void;
  envErrors: Record<string, string>;
}

const LABEL_CLASS =
  "block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1";

const VOLTAGE_OPTIONS = DC_CATALOG_VOLTAGES.map((v) => ({ label: `${v} V`, value: String(v) }));
const DOD_OPTIONS = DC_DOD_PRESETS.map((p) => ({
  label: `${p.description} — ${p.depthPercent} %`,
  value: String(p.depthPercent),
}));
const TEMPERATURE_OPTIONS = DC_TEMPERATURE_DEGREES_C.map((t) => ({ label: `${t} °C`, value: String(t) }));

/** "" is the explicit no-estimate state (spec §2.2) — always the first
 *  option, never omitted, never pre-selected to a city (plan D3). */
const DELIVERY_OPTIONS = [
  { label: "No delivery estimate — list-price comparison", value: "" },
  ...DC_DELIVERY_LOCATIONS.map((l) => ({ label: l.label, value: l.id })),
];

function Field({
  id,
  label,
  children,
  className,
}: {
  id: string;
  label: string;
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <div className={className}>
      <label htmlFor={id} className={LABEL_CLASS}>{label}</label>
      {children}
    </div>
  );
}

export function DcEnvironmentForm({
  state,
  onChange,
  envErrors,
}: DcEnvironmentFormProps): React.JSX.Element {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <Field id="dc-env-voltage" label="Nominal battery voltage">
        <Select
          id="dc-env-voltage"
          name="dc-env-voltage"
          value={String(state.nominalBatteryVoltage)}
          onChange={(v) => onChange({ nominalBatteryVoltage: Number(v) })}
          options={VOLTAGE_OPTIONS}
          error={envErrors.nominalBatteryVoltage}
        />
      </Field>
      <Field id="dc-env-dod" label="Depth of discharge">
        <Select
          id="dc-env-dod"
          name="dc-env-dod"
          value={String(state.depthOfDischargePercent)}
          onChange={(v) => onChange({ depthOfDischargePercent: Number(v) })}
          options={DOD_OPTIONS}
          error={envErrors.depthOfDischargePercent}
        />
      </Field>
      <Field id="dc-env-temperature" label="Battery temperature">
        <Select
          id="dc-env-temperature"
          name="dc-env-temperature"
          value={String(state.batteryTemperatureDegreesC)}
          onChange={(v) => onChange({ batteryTemperatureDegreesC: Number(v) })}
          options={TEMPERATURE_OPTIONS}
          error={envErrors.batteryTemperatureDegreesC}
        />
      </Field>
      <Field id="dc-env-growth" label="Future growth contingency">
        <NumberInput
          id="dc-env-growth"
          name="dc-env-growth"
          value={state.futureGrowthContingencyPercent}
          onChange={(n) => onChange({ futureGrowthContingencyPercent: n })}
          suffix="%"
          min={0}
          max={100}
          error={envErrors.futureGrowthContingencyPercent}
        />
      </Field>
      <Field id="dc-env-margin" label="Design margin">
        <NumberInput
          id="dc-env-margin"
          name="dc-env-margin"
          value={state.designMarginPercent}
          onChange={(n) => onChange({ designMarginPercent: n })}
          suffix="%"
          min={0}
          max={100}
          error={envErrors.designMarginPercent}
        />
      </Field>
      <Field id="dc-env-recharge" label="Recharge rate">
        <NumberInput
          id="dc-env-recharge"
          name="dc-env-recharge"
          value={state.rechargeRatePercent}
          onChange={(n) => onChange({ rechargeRatePercent: n })}
          suffix="%"
          min={1}
          max={100}
          error={envErrors.rechargeRatePercent}
        />
      </Field>
      <Field id="dc-env-delivery" label="Delivery region" className="md:col-span-2">
        <Select
          id="dc-env-delivery"
          name="dc-env-delivery"
          value={state.deliveryLocationId}
          onChange={(v) => onChange({ deliveryLocationId: v })}
          options={DELIVERY_OPTIONS}
          error={envErrors.deliveryLocationId}
        />
      </Field>
    </div>
  );
}
