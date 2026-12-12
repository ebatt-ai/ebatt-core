// Method-popover content map (FR-popover-2).
// Each entry packages a Kicker label, a title, and a ReactNode body
// for the <MethodPopover> from EBATT-COSMIC-005.
//
// The five `ieee485-*` bodies are authored from
// `src/lib/calculations/server/engine-ieee485.ts` and describe what the engine
// computes TODAY — not what a standard prescribes. Kickers are descriptive
// labels, NOT clause citations: the previous `IEEE 485-2020 · §6.5`-style
// kickers were fabricated (EBATT-412 §2.2) and every sentence here must trace
// to an engine line instead.
//
// The three `en50272-2-*` bodies remain `null`; they belong to the hydrogen
// venting calculator and are out of scope for EBATT-412.

import type { ReactNode } from "react";

import { IEEE485_TEMPERATURE_CLAUSE } from "@/lib/calculations/shared/constants-public";

export interface MethodContent {
  kicker: string;
  title: string;
  body: ReactNode;
}

export const METHOD_CONTENT = {
  "ieee485-k-factor": {
    kicker: "CAPACITY RATING FACTOR",
    title: "Capacity rating factor (Kt)",
    // engine-ieee485.ts:18-25 (getKtFactor -> interpolateFromTable), :127-132.
    body: (
      <p>
        Kt converts a required discharge current into the cell capacity needed
        to sustain it for a given duration. The tool looks Kt up from a built-in
        table for the selected battery chemistry and interpolates
        logarithmically on the discharge duration, then divides each load-step
        contribution by it.
      </p>
    ),
  },
  "ieee485-aging-factor": {
    kicker: "SIZING FACTOR",
    title: "Aging factor",
    // engine-ieee485.ts:262-265; defaults at shared/constants-public.ts:168-171.
    body: (
      <p>
        Accounts for the capacity a battery loses over its service life, so the
        bank still meets the duty cycle at end of life. It multiplies the
        required capacity linearly. Leave the Aging Factor field blank and the
        selected chemistry&apos;s default is applied — VRLA 1.25, VLA (flooded)
        1.25, Lithium-Ion 1.1, NiCad 1.2. Enter a value between 1.0 and 2.0 to
        override it.
      </p>
    ),
  },
  "ieee485-design-margin": {
    kicker: "SIZING FACTOR",
    title: "Design margin",
    // engine-ieee485.ts:264-265 (margin multiplies the product); default "1.15"
    // at src/hooks/useIEEE485CalculatorState.ts:130. The final sentence is
    // load-bearing: INDUSTRY_FACTORS[...].additionalMargin is displayed at
    // CosmicIEEE485SizingCalculator.tsx:1187 but never applied.
    body: (
      <p>
        Spare capacity for load growth and for uncertainty in the duty cycle.
        The Design Margin input on this form is the margin the calculation
        applies — the default 1.15 adds 15%, multiplying the required capacity.
        The margin shown under Industry Type is a recommendation for that
        sector; it does not change this calculation on its own.
      </p>
    ),
  },
  "ieee485-temperature-correction": {
    kicker: "SIZING FACTOR",
    title: "Temperature correction factor",
    // EBATT-461 Sprint 4b. getTemperatureFactor at engine-ieee485.ts:262
    // delegates to evaluateTemperatureCorrection
    // (src/lib/calculations/server/temperature-correction.ts), which
    // interpolates the IEEE 485-2020 Table 1 rows and clamps below the coldest
    // one. The retired closed-form coefficient (TEMPERATURE_CONSTANTS at
    // server/tables/battery-specs.ts:68) is no longer read by the engine, so
    // the ASCII hyphen-minus rule that guarded the old formula string died with
    // the formula. This body must keep opening with the literal "Below the 25":
    // it is TEMPERATURE_BODY_PREFIX, the anchor the runtime probe
    // (scripts/verify-ebatt-412-methodology-runtime.ts) locates the copy by.
    // That coupling is enforced by G4b in
    // src/__tests__/scripts/ieee485-methodology-claims-guard.test.ts.
    body: (
      <p>
        Below the 25 °C reference temperature a battery delivers less capacity,
        so the required capacity is multiplied by K_temp, which the tool reads
        from IEEE 485-2020 {IEEE485_TEMPERATURE_CLAUSE} Table 1, interpolating
        linearly between the two adjacent tabulated rows and rounding to two
        decimals. Table 1 is scoped to cells of nominal 1.215 specific gravity
        rated at 25 °C; consult the manufacturer for the specific battery. Below
        4.4 °C — the coldest tabulated row — K_temp is held at 1.300, which is
        not an IEEE 485 value: the standard defers below-range temperatures to
        the manufacturer. At or above 25 °C K_temp is exactly 1.0, and{" "}
        {IEEE485_TEMPERATURE_CLAUSE} treats sizing at the standard temperature
        as conservative practice — the extra capacity a warmer cell delivers is
        retained as design margin rather than sized away.
      </p>
    ),
  },
  // ieee485-section-walk.ts walkSections and engine-ieee485.ts calculateCellSizeContributions:
  // every section is walked, terms are signed, the largest section total governs.
  "ieee485-duty-cycle-method": {
    kicker: "SIZING METHOD",
    title: "Duty cycle method",
    body: (
      <p>
        The load profile is divided into periods at each point where the load
        changes. Section S is the first S periods taken together. In every
        section, each period adds a term of ΔI × Kt (h), where ΔI is the change
        in current at the start of the period and Kt (h) is the time from that
        start to the end of the section, in hours, divided by the fraction of
        rated capacity the cell delivers over that time. The terms are signed: a
        period where the load falls subtracts from its section total. The largest
        section total sets the uncorrected cell size, which is then multiplied by
        the temperature, aging and design-margin factors and rounded up.
      </p>
    ),
  },
  "en50272-2-hydrogen-evolution": {
    kicker: "EN 50272-2 · ANNEX C",
    title: "Hydrogen evolution rate",
    body: null as ReactNode,
  },
  "en50272-2-ventilation-flow": {
    kicker: "EN 50272-2 · §8.2",
    title: "Required ventilation airflow",
    body: null as ReactNode,
  },
  "en50272-2-dilution-factor": {
    kicker: "EN 50272-2 · §8.2.2",
    title: "Hydrogen dilution factor",
    body: null as ReactNode,
  },
} satisfies Record<string, MethodContent>;

export type MethodKey = keyof typeof METHOD_CONTENT;
