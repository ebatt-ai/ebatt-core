"use client";

/**
 * EBATT-939 Sprint 1 / ADR-077 — the LFP-2 rating group the Cosmic IEEE 485
 * calculator shows beside the LFP-1 field group once the lithium tile is
 * selected (spec §4.2).
 *
 * Presentational only: the LFP-2 controls are blank by default and carry the
 * engine's default as a placeholder, so a value the operator never touched
 * stays a `default` on the result rather than being reported as `entered`
 * (spec §2.1/§2.2). The EBATT-942 string-design controls are blank with no
 * placeholder because they have no default. No sizing arithmetic and no
 * default is sent from here; `useLithiumSizingInputs` owns the form state and
 * the request rules. The chemistry line is copy only: an absent `cellChemistry`
 * is what the engine discloses as the default LFP.
 */
import { Kicker } from "@/components/ui/Kicker";
import { NumberInput } from "@/components/ui/NumberInput";
import { Plate } from "@/components/ui/Plate";
import { LITHIUM_DEFAULTS } from "@/lib/calculations/shared/lithium-defaults";
import type {
  LithiumNumericField,
  LithiumRatingRowPart,
  LithiumSizingFieldValues,
} from "@/hooks/useLithiumSizingInputs";

export interface LithiumRatingFieldsProps {
  fields: LithiumSizingFieldValues;
  errors: Readonly<Record<string, string>>;
  onField: (field: LithiumNumericField, value: number | "") => void;
  onRatingRow: (index: number, part: LithiumRatingRowPart, value: number | "") => void;
}

const LABEL_CLASS =
  "block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1";
const HELPER_CLASS = "mt-1 text-xs text-ink-3";
const CONFLICT_CLASS = "mt-1 text-xs text-fault";

const FIXED_CHEMISTRY = "Cell chemistry: LFP (fixed — LFP-2 sizes LFP only).";
const TABLE_HELPER =
  "Enter one C rating per datasheet temperature. A table replaces the single continuous rating; leave every row blank to use that field. A design temperature below the coldest row is refused.";
const STRING_DESIGN_HELPER =
  "Enter the manufacturer's figures. A check whose limits are blank reports \"not checked\"; these checks are advisory and never change the rated Ah.";

const STRING_DESIGN_FIELDS: ReadonlyArray<{
  label: string;
  id: string;
  name: "floatVoltage" | "cellChargeMaxV" | "cellCutoffV" | "cellFloatMinV" | "cellFloatMaxV";
  suffix: string;
}> = [
  { label: "Bus float voltage", id: "lithium-float-voltage", name: "floatVoltage", suffix: "V" },
  {
    label: "Cell charge maximum",
    id: "lithium-cell-charge-max-v",
    name: "cellChargeMaxV",
    suffix: "V/cell",
  },
  { label: "Cell cut-off", id: "lithium-cell-cutoff-v", name: "cellCutoffV", suffix: "V/cell" },
  {
    label: "Float window minimum",
    id: "lithium-cell-float-min-v",
    name: "cellFloatMinV",
    suffix: "V/cell",
  },
  {
    label: "Float window maximum",
    id: "lithium-cell-float-max-v",
    name: "cellFloatMaxV",
    suffix: "V/cell",
  },
];

const RECHARGE_HELPER =
  "No value is assumed: a blank recharge time leaves the recharge not sized, a blank charge current limit is reported as not entered, a blank charge temperature window is not checked, and a blank charge efficiency factor is reported as 1.00.";

const RECHARGE_FIELDS: ReadonlyArray<{
  label: string;
  id: string;
  name:
    | "rechargeTimeHours"
    | "chargeCurrentLimitA"
    | "chargeTemperatureMinC"
    | "chargeTemperatureMaxC"
    | "chargeEfficiencyFactor";
  suffix: string;
}> = [
  { label: "Recharge time", id: "lithium-recharge-time-hours", name: "rechargeTimeHours", suffix: "h" },
  { label: "Charge current limit per module", id: "lithium-charge-current-limit-a", name: "chargeCurrentLimitA", suffix: "A" },
  { label: "Minimum charge temperature", id: "lithium-charge-temperature-min-c", name: "chargeTemperatureMinC", suffix: "°C" },
  { label: "Maximum charge temperature", id: "lithium-charge-temperature-max-c", name: "chargeTemperatureMaxC", suffix: "°C" },
  { label: "Charge efficiency factor", id: "lithium-charge-efficiency-factor", name: "chargeEfficiencyFactor", suffix: "Ah/Ah" },
];

export function LithiumRatingFields({
  fields,
  errors,
  onField,
  onRatingRow,
}: LithiumRatingFieldsProps) {
  return (
    <>
      <Plate level={1} className="p-4 mt-4">
        <Kicker color="rim">LFP-2 RATING BASIS</Kicker>
        <p className={HELPER_CLASS}>{FIXED_CHEMISTRY}</p>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="lithium-max-discharge-temperature" className={LABEL_CLASS}>
              Maximum discharge temperature
            </label>
            <NumberInput
              id="lithium-max-discharge-temperature"
              name="maxDischargeTemperature"
              value={fields.maxDischargeTemperature}
              onChange={(n) => onField("maxDischargeTemperature", n)}
              placeholder={String(LITHIUM_DEFAULTS.maxDischargeTemperature)}
              suffix="°C"
              error={errors.maxDischargeTemperature ?? undefined}
            />
          </div>

          <div>
            <label htmlFor="lithium-starting-charge-percent" className={LABEL_CLASS}>
              Starting charge
            </label>
            <NumberInput
              id="lithium-starting-charge-percent"
              name="startingChargePercent"
              value={fields.startingChargePercent}
              onChange={(n) => onField("startingChargePercent", n)}
              placeholder={String(LITHIUM_DEFAULTS.startingCharge * 100)}
              suffix="%"
              error={errors.startingChargePercent ?? undefined}
            />
          </div>
        </div>

        <p className={HELPER_CLASS}>{TABLE_HELPER}</p>
        {errors.currentRating && (
          <p className={CONFLICT_CLASS} data-testid="lithium-rating-conflict">
            {errors.currentRating}
          </p>
        )}

        <div className="mt-4 space-y-3">
          {fields.ratingRows.map((row, index) => {
            const n = index + 1;
            return (
              <div key={n} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={`lithium-rating-${n}-temperature`} className={LABEL_CLASS}>
                    Row {n} temperature
                  </label>
                  <NumberInput
                    id={`lithium-rating-${n}-temperature`}
                    name={`ratingRow${n}.temperatureC`}
                    value={row.temperatureC}
                    onChange={(v) => onRatingRow(index, "temperatureC", v)}
                    placeholder="°C"
                    error={errors[`ratingRow${n}`] ?? undefined}
                  />
                </div>
                <div>
                  <label htmlFor={`lithium-rating-${n}-c`} className={LABEL_CLASS}>
                    Row {n} C rating
                  </label>
                  <NumberInput
                    id={`lithium-rating-${n}-c`}
                    name={`ratingRow${n}.continuousC`}
                    value={row.continuousC}
                    onChange={(v) => onRatingRow(index, "continuousC", v)}
                    placeholder="C"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </Plate>

      <Plate level={1} className="p-4 mt-4">
        <Kicker color="rim">STRING DESIGN</Kicker>
        <p className={HELPER_CLASS}>{STRING_DESIGN_HELPER}</p>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          {STRING_DESIGN_FIELDS.map((field) => (
            <div key={field.id}>
              <label htmlFor={field.id} className={LABEL_CLASS}>
                {field.label}
              </label>
              <NumberInput
                id={field.id}
                name={field.name}
                value={fields[field.name]}
                onChange={(n) => onField(field.name, n)}
                suffix={field.suffix}
                error={errors[field.name] ?? undefined}
              />
            </div>
          ))}
        </div>

        {errors.floatWindow && (
          <p className={CONFLICT_CLASS} data-testid="lithium-string-design-error">
            {errors.floatWindow}
          </p>
        )}
      </Plate>

      <Plate level={1} className="p-4 mt-4">
        <Kicker color="rim">RECHARGE</Kicker>
        <p className={HELPER_CLASS}>{RECHARGE_HELPER}</p>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
          {RECHARGE_FIELDS.map((field) => (
            <div key={field.id}>
              <label htmlFor={field.id} className={LABEL_CLASS}>
                {field.label}
              </label>
              <NumberInput
                id={field.id}
                name={field.name}
                value={fields[field.name]}
                onChange={(n) => onField(field.name, n)}
                suffix={field.suffix}
                error={errors[field.name] ?? undefined}
              />
            </div>
          ))}
        </div>

        {errors.chargeTemperatureWindow && (
          <p className={CONFLICT_CLASS} data-testid="lithium-recharge-error">
            {errors.chargeTemperatureWindow}
          </p>
        )}
      </Plate>
    </>
  );
}
