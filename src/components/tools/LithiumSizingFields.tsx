"use client";

/**
 * EBATT-914 (L4) / ADR-077 — the LFP-1 field group the Cosmic IEEE 485
 * calculator shows once the lithium tile is selected.
 *
 * Every control is blank by default and carries the LFP-1 default as a
 * placeholder, so a value the operator never touched stays a `default` on the
 * result rather than being reported as `entered` (spec §2.1/§2.2). No sizing
 * arithmetic lives here; `useLithiumSizingInputs` converts the form to the
 * request object. The chemistry label is calculator-facing only: the shared
 * `BATTERY_SPECS_DISPLAY.lithium.name` stays "Lithium-Ion" for L3's report
 * byte-parity (spec §2.4).
 */
import { Kicker } from "@/components/ui/Kicker";
import { LFP_METHOD_VERSION } from "@/lib/calculations/shared/lithium-sizing-types";
import { Input } from "@/components/ui/Input";
import { NumberInput } from "@/components/ui/NumberInput";
import { Plate } from "@/components/ui/Plate";
import type {
  LithiumNumericField,
  LithiumSizingFieldValues,
  LithiumTextField,
  LithiumTierPart,
} from "@/hooks/useLithiumSizingInputs";

export const LITHIUM_CALCULATOR_LABEL = "Lithium iron phosphate (LFP)";

export interface LithiumSizingFieldsProps {
  fields: LithiumSizingFieldValues;
  errors: Readonly<Record<string, string>>;
  systemVoltage: string;
  onField: (field: LithiumNumericField | LithiumTextField, value: number | "" | string) => void;
  onTier: (index: 0 | 1 | 2, part: LithiumTierPart, value: number | "") => void;
}

const LABEL_CLASS =
  "block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1";
const HELPER_CLASS = "mt-1 text-xs text-ink-3";

const GOVERNING_LINE = `Manufacturer's figures govern — enter them from the battery datasheet. A blank field uses the ${LFP_METHOD_VERSION} default shown.`;
const COLD_HELPER =
  "Leave empty if the datasheet gives no cold figure: below 20 °C the result is sized at 100 % and stamped provisional.";
const CELLS_HELPER = `${LFP_METHOD_VERSION} converts power at cells × 3.2 V for the ampere-hour and current checks (36 cells = 115.2 V), not at the nominal system voltage.`;
const TIER_HELPER =
  "Enter a C rating and a duration, or leave both blank. Up to three tiers.";

/** The tier error is owned by the slot pair, so render it once under the pair. */
const TIER_ERROR_CLASS = "mt-1 text-xs text-fault";

export function LithiumSizingFields({
  fields,
  errors,
  systemVoltage,
  onField,
  onTier,
}: LithiumSizingFieldsProps) {
  const parsedVoltage = parseFloat(systemVoltage);
  const cellsPlaceholder =
    Number.isFinite(parsedVoltage) && parsedVoltage > 0
      ? `Auto (${Math.round(parsedVoltage / 3.2)} at ${systemVoltage} V)`
      : "Auto (15 at 48 V)";

  const tier = (
    index: 0 | 1 | 2,
  ): { ratingId: string; secondsId: string; error: string | undefined } => ({
    ratingId: `lithium-tier-${index + 1}-c`,
    secondsId: `lithium-tier-${index + 1}-seconds`,
    error: errors[`tier${index + 1}`],
  });
  const tiers = [tier(0), tier(1), tier(2)];

  return (
    <Plate level={1} className="p-4">
      <Kicker color="rim">{LITHIUM_CALCULATOR_LABEL}</Kicker>
      <p className={HELPER_CLASS}>{GOVERNING_LINE}</p>

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
        <div>
          <label htmlFor="lithium-cells-in-series" className={LABEL_CLASS}>
            Cells in series
          </label>
          <NumberInput
            id="lithium-cells-in-series"
            name="cellsInSeries"
            value={fields.cellsInSeries}
            onChange={(n) => onField("cellsInSeries", n)}
            placeholder={cellsPlaceholder}
            error={errors.cellsInSeries ?? undefined}
            min={1}
            step={1}
          />
          <p className={HELPER_CLASS}>{CELLS_HELPER}</p>
        </div>

        <div>
          <label htmlFor="lithium-usable-percent" className={LABEL_CLASS}>
            Usable capacity
          </label>
          <NumberInput
            id="lithium-usable-percent"
            name="usablePercent"
            value={fields.usablePercent}
            onChange={(n) => onField("usablePercent", n)}
            placeholder="95"
            suffix="%"
            error={errors.usablePercent ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-end-of-life-percent" className={LABEL_CLASS}>
            End of life
          </label>
          <NumberInput
            id="lithium-end-of-life-percent"
            name="endOfLifePercent"
            value={fields.endOfLifePercent}
            onChange={(n) => onField("endOfLifePercent", n)}
            placeholder="80"
            suffix="%"
            error={errors.endOfLifePercent ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-cold-percent" className={LABEL_CLASS}>
            Capacity at the coldest temperature
          </label>
          <NumberInput
            id="lithium-cold-percent"
            name="coldPercent"
            value={fields.coldPercent}
            onChange={(n) => onField("coldPercent", n)}
            placeholder="Not entered"
            suffix="%"
            error={errors.coldPercent ?? undefined}
          />
          <p className={HELPER_CLASS}>{COLD_HELPER}</p>
        </div>
        <div>
          <label htmlFor="lithium-continuous-c" className={LABEL_CLASS}>
            Continuous rating
          </label>
          <NumberInput
            id="lithium-continuous-c"
            name="continuousC"
            value={fields.continuousC}
            onChange={(n) => onField("continuousC", n)}
            placeholder="1"
            suffix="C"
            error={errors.continuousC ?? undefined}
          />
        </div>

        {tiers.map((slot, rawIndex) => {
          const index = rawIndex as 0 | 1 | 2;
          return (
            <div key={slot.ratingId}>
              <label htmlFor={slot.ratingId} className={LABEL_CLASS}>
                Short-time tier {index + 1} rating
              </label>
              <NumberInput
                id={slot.ratingId}
                name={`tier${index + 1}.cRating`}
                value={fields.tiers[index].cRating}
                onChange={(n) => onTier(index, "cRating", n)}
                placeholder="None"
                suffix="C"
              />
              <label
                htmlFor={slot.secondsId}
                className={`${LABEL_CLASS} mt-2`}
              >
                Short-time tier {index + 1} duration
              </label>
              <NumberInput
                id={slot.secondsId}
                name={`tier${index + 1}.durationSeconds`}
                value={fields.tiers[index].durationSeconds}
                onChange={(n) => onTier(index, "durationSeconds", n)}
                placeholder="None"
                suffix="s"
              />
              <p className={HELPER_CLASS}>{TIER_HELPER}</p>
              {slot.error && <p className={TIER_ERROR_CLASS}>{slot.error}</p>}
            </div>
          );
        })}

        <div>
          <label htmlFor="lithium-recovery-seconds" className={LABEL_CLASS}>
            Recovery time
          </label>
          <NumberInput
            id="lithium-recovery-seconds"
            name="recoverySeconds"
            value={fields.recoverySeconds}
            onChange={(n) => onField("recoverySeconds", n)}
            placeholder="Tier duration"
            suffix="s"
            error={errors.recoverySeconds ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-low-charge-c" className={LABEL_CLASS}>
            Low-charge rating
          </label>
          <NumberInput
            id="lithium-low-charge-c"
            name="lowChargeC"
            value={fields.lowChargeC}
            onChange={(n) => onField("lowChargeC", n)}
            placeholder="Warning only"
            suffix="C"
            error={errors.lowChargeC ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-rack-ah" className={LABEL_CLASS}>
            Rack capacity
          </label>
          <NumberInput
            id="lithium-rack-ah"
            name="rackAh"
            value={fields.rackAh}
            onChange={(n) => onField("rackAh", n)}
            placeholder="100"
            suffix="Ah"
            error={errors.rackAh ?? undefined}
          />
        </div>

        <div>
          <label
            htmlFor="lithium-min-discharge-temperature"
            className={LABEL_CLASS}
          >
            Minimum discharge temperature
          </label>
          <NumberInput
            id="lithium-min-discharge-temperature"
            name="minDischargeTemperature"
            value={fields.minDischargeTemperature}
            onChange={(n) => onField("minDischargeTemperature", n)}
            placeholder="−20"
            suffix="°C"
            error={errors.minDischargeTemperature ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-manufacturer" className={LABEL_CLASS}>
            Manufacturer
          </label>
          <Input
            id="lithium-manufacturer"
            name="manufacturer"
            value={fields.manufacturer}
            onChange={(v) => onField("manufacturer", v)}
            placeholder="Optional"
            error={errors.manufacturer ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-model" className={LABEL_CLASS}>
            Model
          </label>
          <Input
            id="lithium-model"
            name="model"
            value={fields.model}
            onChange={(v) => onField("model", v)}
            placeholder="Optional"
            error={errors.model ?? undefined}
          />
        </div>

        <div>
          <label htmlFor="lithium-datasheet-revision" className={LABEL_CLASS}>
            Datasheet revision
          </label>
          <Input
            id="lithium-datasheet-revision"
            name="datasheetRevision"
            value={fields.datasheetRevision}
            onChange={(v) => onField("datasheetRevision", v)}
            placeholder="Optional"
            error={errors.datasheetRevision ?? undefined}
          />
        </div>
      </div>
    </Plate>
  );
}
