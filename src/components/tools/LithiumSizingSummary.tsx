"use client";

/**
 * EBATT-914 (L4) / ADR-077 — the LFP-1 result summary.
 *
 * A pure projection of the engine's `lithiumSizing` block: every figure below
 * is read from the result, never recomputed here (spec §4.5).
 */
import { Kicker } from "@/components/ui/Kicker";
import { Plate } from "@/components/ui/Plate";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";
import type { LithiumGoverningCheck } from "@/lib/calculations/shared/lithium-sizing-types";
import { stringDesignAdvisory } from "@/lib/calculations/shared/lithium-string-design-copy";
import {
  LITHIUM_CATALOGUE_FIELD_ORDER,
  type LithiumCatalogueField,
} from "@/lib/batteries/lithium-catalogue-fill";
import type { LithiumSizingFieldValues } from "@/hooks/lithium-sizing-query";
import { LITHIUM_CATALOGUE_FIELD_LABELS } from "./LithiumCatalogueFill";

export interface LithiumSizingSummaryProps {
  lithiumSizing: IEEE485LithiumSizing;
  /** EBATT-953: the form marks and values the displayed result may be attributed to. */
  catalogue?: {
    marks: ReadonlySet<LithiumCatalogueField>;
    fields: LithiumSizingFieldValues;
  };
}

const GOVERNING: Record<LithiumGoverningCheck, string> = {
  "ampere-hours": "the ampere-hour limit",
  current: "the current limit",
  "low-charge": "the low-charge limit",
};

export function LithiumSizingSummary({ lithiumSizing, catalogue }: LithiumSizingSummaryProps) {
  const stamps = (lithiumSizing.provisional ?? "")
    .split("; ")
    .map((stamp) => stamp.trim())
    .filter((stamp) => stamp.length > 0);
  const factors = lithiumSizing.factors;
  const design = lithiumSizing.stringDesign;
  const appliedAt = factors.currentRatingAppliedAtC?.value ?? null;
  const continuousCatalogue =
    factors.continuousC.source === "entered" &&
    appliedAt === null &&
    catalogue?.marks.has("continuousC") === true &&
    catalogue?.fields.continuousC === factors.continuousC.value;
  const maxTemp = factors.maxDischargeTemperature;
  const maxTempCatalogue =
    maxTemp !== undefined &&
    maxTemp.source === "entered" &&
    catalogue?.marks.has("maxDischargeTemperature") === true &&
    catalogue?.fields.maxDischargeTemperature === maxTemp.value;
  return (
    <div data-testid="lithium-sizing-summary">
      <Plate level={2} accent="rim" className="p-4">
        <Kicker color="rim">
          LITHIUM IRON PHOSPHATE (LFP) · {lithiumSizing.methodVersion}
        </Kicker>
        {stamps.length > 0 && (
          <div data-testid="lithium-provisional" className="mt-2 space-y-1">
            {stamps.map((stamp) => (
              <p key={stamp} className="text-xs text-warn">
                {stamp.endsWith(".") ? stamp : `${stamp}.`}
              </p>
            ))}
          </div>
        )}
        <p className="mt-1 text-sm text-ink-bright">
          Sized by: {GOVERNING[lithiumSizing.governedBy]}
        </p>
        <p className="text-xs text-ink-3" data-testid="lithium-racks">
          Racks: {lithiumSizing.racks.racksRequired} required /{" "}
          {lithiumSizing.racks.racksInstalled} installed
        </p>
        <p className="text-xs text-ink-3" data-testid="lithium-crate">
          Largest load on {lithiumSizing.racks.racksRequired} racks:{" "}
          {lithiumSizing.racks.cRateOnRequiredRacks.toFixed(2)} C
        </p>
        <p className="text-xs text-ink-3" data-testid="lithium-rated-ah">
          Rated capacity: {lithiumSizing.ratedAhOneDecimal.toFixed(1)} Ah
        </p>
        <p className="text-xs text-ink-3" data-testid="lithium-current-rating">
          Current rating: {factors.continuousC.value} C (
          {continuousCatalogue ? "catalogue" : factors.continuousC.source}
          {appliedAt === null ? "" : `, table row ${appliedAt} °C`})
        </p>
        {design && (
          <div data-testid="lithium-string-design" className="mt-2 space-y-1">
            {design.checks.map((check) => (
              <p key={check.id} data-testid={`lithium-string-check-${check.id}`} className="text-xs text-ink-3">
                {check.message}
              </p>
            ))}
            <p data-testid="lithium-string-advisory" className="text-xs text-ink-3">
              {stringDesignAdvisory(design)}
            </p>
          </div>
        )}
        {lithiumSizing.currentMap && (
          <div data-testid="lithium-current-map" className="mt-2 space-y-1">
            {lithiumSizing.currentMap.messages.map((message) => (
              <p key={message} className="text-xs text-ink-3">
                {message}
              </p>
            ))}
            <p className="text-xs text-ink-3" data-testid="lithium-current-map-steps">
              {lithiumSizing.currentMap.steps
                .map((step) =>
                  step.limitA === null
                    ? `step ${step.stepIndex + 1}: no cell at or below ${(step.startStateOfCharge * 100).toFixed(1)} %`
                    : `step ${step.stepIndex + 1}: ${step.moduleCurrentA?.toFixed(1)} A of ${step.limitA} A per module (${step.stateOfChargePct} % row)`,
                )
                .join(" · ")}
            </p>
          </div>
        )}
        {factors.startingCharge && (
          <p className="text-xs text-ink-3" data-testid="lithium-starting-charge">
            Starting charge: {(factors.startingCharge.value * 100).toFixed(1)} % (
            {factors.startingCharge.source})
          </p>
        )}
        {factors.maxDischargeTemperature && (
          <p className="text-xs text-ink-3" data-testid="lithium-max-discharge-temperature">
            Maximum discharge temperature: {factors.maxDischargeTemperature.value} °C (
            {maxTempCatalogue ? "catalogue" : factors.maxDischargeTemperature.source})
          </p>
        )}
        {catalogue && catalogue.marks.size > 0 && (
          <p className="text-xs text-ink-3" data-testid="lithium-catalogue-fill">
            Catalogue fill in the form:{" "}
            {LITHIUM_CATALOGUE_FIELD_ORDER.filter((key) => catalogue.marks.has(key))
              .map((key) => LITHIUM_CATALOGUE_FIELD_LABELS[key])
              .join(", ")}
            .
          </p>
        )}
        {lithiumSizing.recharge && (
          <div data-testid="lithium-recharge" className="mt-2 space-y-1">
            {lithiumSizing.recharge.messages.map((message, index) => (
              <p key={index} className="text-xs text-ink-3">
                {message}
              </p>
            ))}
            {lithiumSizing.recharge.chargeTemperature && (
              <p data-testid="lithium-charge-temperature" className="text-xs text-ink-3">
                {lithiumSizing.recharge.chargeTemperature.message}
              </p>
            )}
          </div>
        )}
      </Plate>
    </div>
  );
}
