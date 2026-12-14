/**
 * The one production formatter and the candidate reasoning builder. Moved
 * verbatim from `discharge-adequacy.ts` and `selection-engine.ts` by EBATT-956
 * Sprint 1; no behaviour change. Sprint 2 adds the two-check formatter here.
 */
import type { BatteryRow, RatingBasis } from "./schemas";
import type { Configuration } from "./selection-schemas";
import type { DischargeChecks, DischargeVerdict } from "./discharge-adequacy";
import type { CatalogueRateQuality } from "./catalogue-rate-quality";
import { capacityAtReferenceBasis, referenceBasisFactor } from "./capacity-basis";

/**
 * EBATT-976: the one sentence a flagged battery carries instead of the
 * discharge-check sentence. It never presents the check as passed or failed —
 * only that the published currents cannot prove it.
 */
export const CATALOGUE_RATE_DATA_QUALITY_REASONING =
  "Discharge adequacy could not be confirmed: the published discharge currents exceed " +
  "the rated capacity, so the catalogue rate data is under review.";

/**
 * EBATT-804: the temperature at which the row's `nominal_capacity_ah` is rated,
 * fed to the IEEE 485 25 °C basis conversion. Shared by the engine's
 * `capacityOf` and `generateReasoning` below.
 */
export const refTempOf = (b: BatteryRow): number | null | undefined =>
  b.rating_basis?.capacity_ref_temp_c;

/** The 10-hour rate the IEEE 485 selection comparison assumes (EBATT-990). */
export const REFERENCE_RATE_HOURS = 10;

export interface OffReferenceRatingInput {
  nominal_capacity_ah: number;
  rating_basis?: RatingBasis | null;
}

/**
 * The one disclosure sentence for a rating whose duration is not the 10-hour
 * reference, or null for a 10-hour basis and for a row with no stored basis.
 * Values are printed as stored (1.75, never rounded to 1.8).
 *
 * EBATT-990: pure and client-importable — the search card, the calculator
 * results and the assistant card all render this same sentence.
 */
export function offReferenceRatingNote(battery: OffReferenceRatingInput): string | null {
  const basis = battery.rating_basis;
  if (basis == null || basis.capacity_rate_hours === REFERENCE_RATE_HOURS) return null;
  return (
    `Rated ${battery.nominal_capacity_ah} Ah at ${basis.capacity_rate_hours} h to ` +
    `${basis.end_cell_voltage} V/cell at ${basis.capacity_ref_temp_c} °C; ` +
    `compared on the printed rating, not a 10-hour rating.`
  );
}

/** Render amps at one decimal, dropping a trailing `.0`. */
function formatAmps(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/**
 * Single formatter for both the exclusion reason (§3.4) and the eligible
 * candidate's reasoning line (§3.6) — one band, one sentence, so the two can
 * never drift apart.
 *
 * Claim/effect parity (`.claude/rules/quality-gates.md`): every number in the
 * sentence comes from the verdict, and the comparand phrase comes from the
 * resolver that actually produced `requiredCurrentA`.
 */
export function formatDischargeVerdict(
  verdict: DischargeVerdict,
  durationMinutes: number,
  check: "peak" | "continuous" = "peak",
): string {
  switch (verdict.status) {
    case "not-applicable":
      return `No ${check} current requirement supplied; discharge adequacy was not evaluated.`;
    case "adequate": {
      const core =
        `Discharge rate meets the ${formatAmps(verdict.peakCurrentA)}A ${check} current requirement ` +
        `(${formatAmps(verdict.availableRateA)}A available vs ${formatAmps(verdict.requiredCurrentA)}A ` +
        `required ${verdict.comparandLabel} at ${durationMinutes} min)`;
      // `published-lower-bound` did not read a rate at `durationMinutes` — say
      // where the number came from rather than implying it was published here.
      return verdict.basis === "published-lower-bound"
        ? `${core}; ${durationMinutes} min is not tabulated, so this is the rate published ` +
            `at the nearest longer duration (${verdict.sourceDurationMinutes} min), which the ` +
            `battery is guaranteed to beat over a shorter discharge.`
        : `${core}.`;
    }
    case "inadequate":
      // Claim/effect parity: only an `exact` basis may be called "published
      // rate ... for <durationMinutes> min". On a `published-lower-bound` the
      // manufacturer published nothing at this duration, and the bound alone
      // cannot prove a shortfall — only that adequacy is not demonstrated.
      return verdict.basis === "published-lower-bound"
        ? `Cannot be shown to deliver ${formatAmps(verdict.requiredCurrentA)}A ` +
            `${verdict.comparandLabel} for ${durationMinutes} min — that duration is not ` +
            `tabulated, and the nearest longer published duration ` +
            `(${verdict.sourceDurationMinutes} min) rates it at only ` +
            `${formatAmps(verdict.availableRateA)}A at ${verdict.endVoltagePerCell} V/cell.`
        : `Cannot deliver ${formatAmps(verdict.requiredCurrentA)}A ${verdict.comparandLabel} ` +
            `for ${durationMinutes} min — published rate is ` +
            `${formatAmps(verdict.availableRateA)}A at ${verdict.endVoltagePerCell} V/cell.`;
    case "no-data": {
      // EBATT-443 §4.3 / ADR-019 addendum (a.3) item 4: a lookup that finds no
      // rows at the selected end voltage must SAY SO rather than emit one
      // sentence for four materially different reasons. The old single string
      // asserted a voltage-specific absence even for a battery with no data at
      // all, and asserted absence even when a rate existed but was rejected as
      // not manufacturer-published.
      //
      // Every branch keeps the `... cannot be guaranteed` tail. The verdict
      // proves absence of evidence, never a proven shortfall — adding the basis
      // makes the claim MORE PRECISE, never stronger. Never collapse one of
      // these into "cannot deliver" / "cannot be shown to deliver", which are
      // the `inadequate` claims and require a published rate to support them.
      const tail =
        `${formatAmps(verdict.requiredCurrentA)}A ${verdict.comparandLabel} ` +
        `cannot be guaranteed.`;
      switch (verdict.basis) {
        case "no-rates":
          return `No published discharge data for this battery at any end voltage; ${tail}`;
        case "no-rates-at-voltage":
          return (
            `No published discharge rows at ${verdict.endVoltagePerCell} V/cell — ` +
            `this battery publishes discharge data, but not at the selected end ` +
            `voltage; ${tail}`
          );
        case "duration-out-of-range":
          return (
            `Published discharge data at ${verdict.endVoltagePerCell} V/cell does not ` +
            `reach ${durationMinutes} min; ${tail}`
          );
        case "extrapolated":
          return (
            `The only rate available at ${verdict.endVoltagePerCell} V/cell for ` +
            `${durationMinutes} min is extrapolated beyond the published range, so it ` +
            `is not manufacturer-published evidence; ${tail}`
          );
        default:
          // `exact` and `published-lower-bound` are in GATE_ELIGIBLE_BASES so
          // never reach `no-data`; `interpolated` requires chord mode, which the
          // gate never requests. Unreachable today — and deliberately NOT a
          // throw. This formatter runs on the request path of
          // `/api/v1/batteries/select`, so an internal invariant violation here
          // would surface as an HTTP 500 on the public edge. Falling back to the
          // pre-EBATT-443 generic sentence is vague but never false.
          return (
            `No published discharge data at ${verdict.endVoltagePerCell} V/cell for ` +
            `${durationMinutes} min; ${tail}`
          );
      }
    }
  }
}

/**
 * THE sentence every candidate carries. It states the design totals, the
 * candidate's own per-string figures, and both checks. It never compares the
 * peak with a rate published at the backup duration.
 */
export function formatDischargeChecks(
  checks: DischargeChecks,
  stringsInParallel: number,
): string {
  const { peak, continuous } = checks;
  if (peak.input === null && continuous.input === null) {
    return "No peak current requirement supplied; discharge adequacy was not evaluated.";
  }

  const suppliedVerdicts = [peak, continuous].filter(
    (c) => c.input !== null && c.verdict.status !== "not-applicable",
  );
  const perBattery = suppliedVerdicts.some(
    (c) => c.verdict.status !== "not-applicable" && c.verdict.comparandLabel === "per battery",
  );

  const totals: string[] = [];
  if (peak.input !== null) {
    totals.push(`${formatAmps(peak.input.currentA)}A peak for ${peak.input.durationMinutes} min`);
  }
  if (continuous.input !== null) {
    totals.push(`${formatAmps(continuous.input.currentA)}A for ${continuous.input.durationMinutes} min`);
  }

  let comparand: string;
  if (perBattery) {
    const figures = suppliedVerdicts.map((c) =>
      c.verdict.status === "not-applicable" ? "" : `${formatAmps(c.verdict.requiredCurrentA)}A`,
    );
    comparand = `per battery: ${figures.filter((f) => f !== "").join(" and ")}`;
  } else {
    const label = stringsInParallel === 1 ? "1 string" : `${stringsInParallel} strings`;
    const figures: string[] = [];
    if (peak.input !== null) figures.push(`${formatAmps(peak.input.currentA / stringsInParallel)}A`);
    if (continuous.input !== null) {
      figures.push(`${formatAmps(continuous.input.currentA / stringsInParallel)}A`);
    }
    comparand = `with ${label}: ${figures.join(" and ")} per string`;
  }

  const peakClause =
    peak.input === null
      ? "Peak check: not evaluated (no peak current supplied)."
      : `Peak check: ${formatDischargeVerdict(peak.verdict, peak.input.durationMinutes, "peak")}`;
  const continuousClause =
    continuous.input === null
      ? "Continuous check: not evaluated (no continuous current supplied)."
      : `Continuous check: ${formatDischargeVerdict(continuous.verdict, continuous.input.durationMinutes, "continuous")}`;

  return `${totals.join("; ")}; ${comparand}. ${peakClause} ${continuousClause}`;
}

export function generateReasoning(
  battery: BatteryRow,
  config: Configuration,
  checks: DischargeChecks,
  temperatureMin?: number,
  temperatureMax?: number,
  catalogueRateQuality?: CatalogueRateQuality | null,
): string[] {
  const reasons: string[] = [];

  // Capacity reasoning
  const marginStr = config.capacityMarginPercent.toFixed(0);
  if (config.stringsInParallel === 1) {
    reasons.push(
      `Provides ${marginStr}% capacity margin with a single string of ${config.cellsInSeries} cells.`,
    );
  } else {
    reasons.push(
      `Requires ${config.stringsInParallel} parallel strings (${config.cellsInSeries} cells each, ${config.totalUnits} total units) for ${marginStr}% capacity margin.`,
    );
  }

  // EBATT-990: disclose a non-10-hour printed rating straight after the margin
  // line — but only when no 25 °C conversion applies (the EBATT-804 line below
  // already speaks then; the two must never stack).
  const refTempC = refTempOf(battery);
  const factor = referenceBasisFactor(refTempC, battery.chemistry);
  const ratingNote = factor === 1 ? offReferenceRatingNote(battery) : null;
  if (ratingNote !== null) reasons.push(ratingNote);

  // EBATT-804 (amendment 6, Claim ↔ Effect): `providedCapacityAh` and the
  // margin above sit on the 25 °C basis while the served row keeps its printed
  // rating. Say so, and show the arithmetic, exactly when a conversion applied.
  if (factor !== 1) {
    const converted = capacityAtReferenceBasis(
      battery.nominal_capacity_ah,
      refTempC,
      battery.chemistry,
    );
    reasons.push(
      `Capacity compared on the IEEE 485 25 °C basis: rated ${battery.nominal_capacity_ah} Ah at ${refTempC} °C × ${factor} (Table 1) = ${converted.toFixed(1)} Ah.`,
    );
  }

  // Discharge rate reasoning (EBATT-423, §3.6 / A7).
  // Previously this read `score.dischargeRateAdequacy` and emitted nothing for
  // the 40-99 band — the band where published data *proves* a shortfall. Every
  // candidate that reaches the user now carries a discharge statement, so no
  // score in that band can arrive unexplained.
  reasons.push(
    catalogueRateQuality
      ? CATALOGUE_RATE_DATA_QUALITY_REASONING
      : formatDischargeChecks(checks, config.stringsInParallel),
  );

  // Weight reasoning
  if (config.totalWeightKg !== null) {
    reasons.push(
      `Total system weight: ${config.totalWeightKg.toFixed(1)} kg (${battery.weight_kg?.toFixed(1)} kg per unit).`,
    );
  }

  // Design life reasoning
  if (battery.design_life_years !== null) {
    reasons.push(`Design life: ${battery.design_life_years} years.`);
  }

  // Temperature environment notes
  if (temperatureMin !== undefined && temperatureMin < 0) {
    reasons.push(
      `Cold environment (${temperatureMin}°C): capacity derating may apply.`,
    );
  }
  if (temperatureMax !== undefined && temperatureMax > 40) {
    reasons.push(
      `Hot environment (${temperatureMax}°C): battery life may be shortened.`,
    );
  }

  return reasons;
}
