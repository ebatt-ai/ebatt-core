/**
 * Deterministic IEEE 485 duty-cycle construction (EBATT-396 Sprint 1, #502;
 * multi-event loads EBATT-962 Sprint 1, #3185).
 *
 * The AI Assistant collects load values from the user (continuous load,
 * autonomy, momentary events) but previously let the model author the
 * `LoadStep[]` timings itself, which placed the momentary load at t=0 and
 * oversized the battery 15.7x. This module converts those inputs into the duty
 * cycle server-side. Each supplied `MomentaryEvent` is placed at the minute it
 * occurs; the function never moves it. The legacy scalar pair is the no-start
 * fallback and is placed at the END of the discharge as this module's
 * conservative choice — not because IEEE 485 requires it.
 *
 * Pure and client-safe: no `server-only` marker, no Node builtins.
 */
import type { LoadStep } from "./types";
import { wattsToAmps } from "./load-power-conversion";

/** One momentary load the user or document places at a stated minute. */
export interface MomentaryEvent {
  /** User-facing name, e.g. "CB tripping". */
  label: string;
  /** Current in amps; one of amps/watts is required. */
  amps?: number;
  /** Power in watts; one of amps/watts is required. */
  watts?: number;
  /** Absolute start minute from the beginning of the discharge (0-based). */
  startMinute: number;
  /** Event duration in seconds. */
  durationSeconds: number;
}

/** Scalar duty-cycle inputs as collected by the IEEE 485 input template. */
export interface DutyCycleSummary {
  /** Continuous load carried for the whole autonomy period, in watts. */
  totalLoadWatts: number;
  /** Discharge duration in minutes. Must be finite and > 0. */
  autonomyMinutes: number;
  /** Nominal DC system voltage. Must be finite and > 0. */
  systemVoltage: number;
  /** Load coupling; defaults to "dc". */
  loadType?: "dc" | "ac";
  /** Optional momentary pulse magnitude, in watts. */
  momentaryLoadWatts?: number;
  /** Optional momentary pulse duration, in seconds. */
  momentaryDurationSeconds?: number;
  /** Every stated event, each placed at its own startMinute. */
  momentaryEvents?: readonly MomentaryEvent[];
  /** AC only; defaults to 0.85. Ignored for DC loads. */
  powerFactor?: number;
  /** AC only; defaults to 0.92. Ignored for DC loads. */
  inverterEfficiency?: number;
}

/** Default power factor applied to AC loads when the caller omits one. */
const DEFAULT_AC_POWER_FACTOR = 0.85;
/** Default inverter efficiency applied to AC loads when the caller omits one. */
const DEFAULT_AC_INVERTER_EFFICIENCY = 0.92;
/** DC loads bypass both corrections in the engine, so both are unity. */
const DC_UNITY_FACTOR = 1;
/** Watts per kilowatt — the engine expects `LoadStep.power` in kW. */
const WATTS_PER_KW = 1000;
/** Seconds per minute — duty-cycle timings are expressed in minutes. */
const SECONDS_PER_MINUTE = 60;

/**
 * Build an IEEE 485 duty cycle from the template's scalar inputs.
 *
 * Returns `[]` for input that cannot describe a discharge (non-finite or
 * non-positive autonomy or system voltage); callers map that to a tool error.
 */
export function buildDutyCycleFromSummary(summary: DutyCycleSummary): LoadStep[] {
  const { totalLoadWatts, autonomyMinutes, systemVoltage } = summary;
  if (!Number.isFinite(autonomyMinutes) || autonomyMinutes <= 0) return [];
  if (!Number.isFinite(systemVoltage) || systemVoltage <= 0) return [];

  const type = summary.loadType ?? "dc";
  // convertLoadToDCCurrent ignores both for DC loads (engine-ieee485.ts:45).
  const powerFactor =
    type === "ac" ? (summary.powerFactor ?? DEFAULT_AC_POWER_FACTOR) : DC_UNITY_FACTOR;
  const inverterEfficiency =
    type === "ac"
      ? (summary.inverterEfficiency ?? DEFAULT_AC_INVERTER_EFFICIENCY)
      : DC_UNITY_FACTOR;

  const steps: LoadStep[] = [
    {
      id: 1,
      type,
      power: totalLoadWatts / WATTS_PER_KW, // engine expects kW
      current: wattsToAmps(totalLoadWatts, systemVoltage), // display only
      startTime: 0,
      endTime: autonomyMinutes,
      duration: autonomyMinutes,
      powerFactor,
      inverterEfficiency,
      description: "Continuous load (full autonomy)",
    },
  ];

  const watts = summary.momentaryLoadWatts ?? 0;
  const seconds = summary.momentaryDurationSeconds ?? 0;

  // Each stated event keeps its own timing. An event that cannot fit the
  // discharge invalidates the whole cycle: never clamp and never move it.
  for (const event of summary.momentaryEvents ?? []) {
    const durationMin = event.durationSeconds / SECONDS_PER_MINUTE;
    const eventWatts = event.watts ?? (event.amps ?? 0) * systemVoltage;
    if (
      !Number.isFinite(event.startMinute) ||
      !Number.isFinite(durationMin) ||
      event.startMinute < 0 ||
      event.durationSeconds <= 0 ||
      !Number.isFinite(eventWatts) ||
      eventWatts <= 0 ||
      event.startMinute + durationMin > autonomyMinutes + 1e-9
    ) {
      return [];
    }
    steps.push({
      id: steps.length + 1,
      type,
      power: eventWatts / WATTS_PER_KW,
      current: wattsToAmps(eventWatts, systemVoltage),
      startTime: event.startMinute,
      endTime: event.startMinute + durationMin,
      duration: durationMin,
      powerFactor,
      inverterEfficiency,
      description: `Momentary load — ${event.label} (${event.durationSeconds}s at minute ${event.startMinute})`,
    });
  }

  if (watts > 0 && seconds > 0) {
    // Legacy no-start fallback: no minute was given, so this module places the
    // pulse at the END of the discharge as a conservative choice — the engine's
    // Kt weighting then discounts it (Kt=0.287 at 1 min) instead of charging it
    // across the whole discharge (#502). This is not an IEEE 485 requirement.
    const durationMin = seconds / SECONDS_PER_MINUTE;
    const startTime = Math.max(autonomyMinutes - durationMin, 0);
    steps.push({
      id: steps.length + 1,
      type,
      power: watts / WATTS_PER_KW,
      current: wattsToAmps(watts, systemVoltage),
      startTime,
      endTime: autonomyMinutes,
      duration: autonomyMinutes - startTime,
      powerFactor,
      inverterEfficiency,
      description: `Momentary load (${seconds}s at end of duty cycle; no start minute given)`,
    });
  }

  return steps;
}
