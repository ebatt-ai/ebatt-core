/**
 * Duty-cycle input for the `calculateIEEE485` tool (EBATT-962 Sprint 1, #3185).
 *
 * The tool accepts every momentary event with its stated start minute and the
 * project's saved sequential profile. This module owns the spreadable Zod
 * fields, the profile/scalar branch, event validation and the model-facing
 * echo, so `calculation-tools.ts` stays a thin wiring layer.
 *
 * Pure and client-safe: no `server-only` marker, no Node builtins.
 */
import { z } from "zod";
import type { LoadStep } from "@/lib/calculations/shared/types";
import {
  buildDutyCycleFromSummary,
  type MomentaryEvent,
} from "@/lib/calculations/shared/duty-cycle-builder";
import { projectStepsToCalculatorLoads } from "@/lib/project-context/calculator-hydrate";
import { wattsToAmps } from "@/lib/calculations/shared/load-power-conversion";

const SECONDS_PER_MINUTE = 60;
/** Absorbs floating-point drift when an event ends exactly at autonomy. */
const WINDOW_TOLERANCE_MINUTES = 1e-9;

/** One persisted profile step, as `loadStepSchema` stores it. */
export const loadProfileStepSchema = z.object({
  durationMinutes: z.number().positive(),
  loadKw: z.number().positive(),
  label: z.string().min(1),
});

/** One momentary load with its stated start minute. */
export const momentaryEventSchema = z.object({
  label: z.string().min(1),
  amps: z.number().positive().optional(),
  watts: z.number().positive().optional(),
  startMinute: z.number().nonnegative(),
  durationSeconds: z.number().positive(),
});

/** Spread into `calculateIEEE485`'s inputSchema. */
export const dutyCycleInputFields = {
  momentaryLoadWatts: z
    .number()
    .nonnegative()
    .optional()
    .describe(
      "Single momentary event in watts when no start minute is given; placed at the end.",
    ),
  momentaryDurationSeconds: z
    .number()
    .nonnegative()
    .optional()
    .describe("Duration of the single momentary event in seconds."),
  momentaryEvents: z
    .array(momentaryEventSchema)
    .optional()
    .describe(
      "Every momentary load with its stated start minute. Pass one entry per load; never drop or move one.",
    ),
  loadProfileSteps: z
    .array(loadProfileStepSchema)
    .optional()
    .describe(
      "The project's saved sequential load profile. When present it is the sizing source; do not also pass a scalar total.",
    ),
};

export interface DutyCycleInput {
  totalLoadWatts?: number;
  autonomyMinutes?: number;
  systemVoltage: number;
  loadType?: "dc" | "ac";
  momentaryLoadWatts?: number;
  momentaryDurationSeconds?: number;
  momentaryEvents?: readonly MomentaryEvent[];
  loadProfileSteps?: readonly {
    durationMinutes: number;
    loadKw: number;
    label: string;
  }[];
}

export type BuiltDutyCycle =
  | { ok: true; loads: LoadStep[]; source: "profile" | "scalar" }
  | { ok: false; error: string };

function isPositiveFinite(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

/** Resolve one event's power in watts; `undefined` when neither amps nor watts is set. */
function eventPowerWatts(
  event: MomentaryEvent,
  systemVoltage: number,
): number | undefined {
  if (event.watts !== undefined) return event.watts;
  if (event.amps !== undefined) return event.amps * systemVoltage;
  return undefined;
}

/**
 * Resolve one event's current in amps for display. On the scalar path the event
 * has already passed `buildDutyCycleForTool`'s exactly-one-of amps/watts check;
 * the profile path skips that check, so a missing pair can reach here. It throws
 * rather than defaulting, and the tool's catch returns it as a model-visible error.
 */
function eventCurrentAmps(
  event: MomentaryEvent,
  systemVoltage: number,
): number {
  if (event.amps !== undefined) return event.amps;
  if (event.watts !== undefined) return wattsToAmps(event.watts, systemVoltage);
  throw new Error(
    `Momentary load "${event.label}" must pass exactly one of amps or watts.`,
  );
}

/**
 * Build the engine input from either the saved profile or the scalar inputs.
 *
 * The profile wins when present: its events are already flattened into the
 * sequential steps, so adding `momentaryEvents` on top would double-count them.
 * Every event is validated before the builder runs; an event outside the
 * discharge is a model-visible error, never clamped or moved.
 */
export function buildDutyCycleForTool(input: DutyCycleInput): BuiltDutyCycle {
  if (!isPositiveFinite(input.systemVoltage)) {
    return { ok: false, error: "systemVoltage must be a positive number." };
  }

  if (input.loadProfileSteps?.length) {
    return {
      ok: true,
      source: "profile",
      // projectStepsToCalculatorLoads takes a mutable array; the input is readonly.
      loads: projectStepsToCalculatorLoads(
        [...input.loadProfileSteps],
        input.systemVoltage,
      ),
    };
  }

  if (!isPositiveFinite(input.autonomyMinutes)) {
    return {
      ok: false,
      error: "autonomyMinutes is required when no saved load profile is supplied.",
    };
  }

  if (!isPositiveFinite(input.totalLoadWatts)) {
    return {
      ok: false,
      error: "totalLoadWatts is required when no saved load profile is supplied.",
    };
  }

  for (const event of input.momentaryEvents ?? []) {
    const endMinute =
      event.startMinute + event.durationSeconds / SECONDS_PER_MINUTE;
    if (
      event.startMinute < 0 ||
      endMinute > input.autonomyMinutes + WINDOW_TOLERANCE_MINUTES
    ) {
      return {
        ok: false,
        error: `Momentary load "${event.label}" starts at minute ${event.startMinute} and ends at ${endMinute.toFixed(2)} min, outside the 0–${input.autonomyMinutes} min discharge. Pass a start minute inside the discharge; the tool never moves it.`,
      };
    }
    if ((event.amps === undefined) === (event.watts === undefined)) {
      return {
        ok: false,
        error: `Momentary load "${event.label}" must pass exactly one of amps or watts.`,
      };
    }
    const eventWatts = eventPowerWatts(event, input.systemVoltage);
    if (!isPositiveFinite(eventWatts)) {
      return {
        ok: false,
        error: `Momentary load "${event.label}" must resolve to a positive power in watts.`,
      };
    }
  }

  const loads = buildDutyCycleFromSummary({
    totalLoadWatts: input.totalLoadWatts,
    autonomyMinutes: input.autonomyMinutes,
    systemVoltage: input.systemVoltage,
    loadType: input.loadType,
    momentaryLoadWatts: input.momentaryLoadWatts,
    momentaryDurationSeconds: input.momentaryDurationSeconds,
    momentaryEvents: input.momentaryEvents,
  });
  return { ok: true, source: "scalar", loads };
}

/** Round to one decimal, as the tool has echoed currents since EBATT-396. */
export function dutyCycleEcho(loads: readonly LoadStep[]): {
  description: string;
  startTime: number;
  endTime: number;
  currentA: number;
}[] {
  return loads.map((load) => ({
    description: load.description,
    startTime: load.startTime,
    endTime: load.endTime,
    currentA: Math.round(load.current * 10) / 10,
  }));
}

/** The model-supplied events, with amps resolved for display. */
export function momentaryEventsEcho(
  events: readonly MomentaryEvent[] | undefined,
  systemVoltage: number,
): {
  label: string;
  amps: number;
  startMinute: number;
  durationSeconds: number;
}[] {
  return (events ?? []).map((event) => ({
    label: event.label,
    amps: Math.round(eventCurrentAmps(event, systemVoltage) * 10) / 10,
    startMinute: event.startMinute,
    durationSeconds: event.durationSeconds,
  }));
}
