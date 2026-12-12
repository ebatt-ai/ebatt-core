/**
 * EBATT-776 (PRD Z1): the one client-side owner of a calculator load row's
 * derived `current`.
 *
 * `LoadStep.current` is derived from `power` and the system voltage. Before
 * EBATT-776 the hook recomputed it on a power/type edit and in the voltage
 * control's handler only, so a voltage set by project hydration left the seeded
 * 48 V current beside a 125 V readout. The engine never reads `current` for
 * sizing: it derives amperes from power in `convertLoadToDCCurrent`
 * (engine-ieee485.ts), with the same formula as `loadCurrentAmps` below.
 */
import type { LoadStep } from "./types";

/** What an empty or unparseable voltage control falls back to (the hook's `|| 48`). */
export const FALLBACK_SYSTEM_VOLTAGE_V = 48;

/** Inverter efficiency assumed for an AC row that carries none. */
const DEFAULT_INVERTER_EFFICIENCY = 0.92;

/**
 * The row a fresh form opens with: 10 kW DC for an hour. `current` is its value
 * at the default 48 V (`config.ui.calculator.ieee485.systemVoltage`); the hook's
 * voltage setter recomputes it for any other voltage.
 */
export const SEEDED_DC_LOAD: Readonly<Omit<LoadStep, "id">> = {
  type: "dc",
  power: 10,
  current: 208.33,
  startTime: 0,
  endTime: 60,
  duration: 60,
  powerFactor: 1,
  inverterEfficiency: DEFAULT_INVERTER_EFFICIENCY,
  description: "Main DC Load",
};

/**
 * Amperes a load draws from the DC bus. DC: kW × 1000 / V. AC: `power` is
 * apparent power, so kVA × PF × 1000 / (V × η).
 */
export function loadCurrentAmps(
  power: number,
  voltage: number,
  type: "dc" | "ac",
  powerFactor = 1,
  inverterEfficiency = DEFAULT_INVERTER_EFFICIENCY,
): number {
  if (type === "dc") return (power * 1000) / voltage;
  return (power * powerFactor * 1000) / (voltage * inverterEfficiency);
}

/** The voltage control's string as volts, with the hook's existing fallback. */
export function parseSystemVoltage(systemVoltage: string): number {
  return parseFloat(systemVoltage) || FALLBACK_SYSTEM_VOLTAGE_V;
}

/** `loads` with every `current` recomputed at `systemVoltage`. Never mutates its input. */
export function withLoadCurrentsAt(
  loads: readonly LoadStep[],
  systemVoltage: string,
): LoadStep[] {
  const voltage = parseSystemVoltage(systemVoltage);
  return loads.map((load) => ({
    ...load,
    current: loadCurrentAmps(load.power, voltage, load.type, load.powerFactor, load.inverterEfficiency),
  }));
}
