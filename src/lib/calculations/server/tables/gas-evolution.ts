/**
 * EN 50272-2 Hydrogen Venting Constants
 * Gas evolution currents, safety factors, environmental corrections.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

export const EN_50272_2_CONSTANTS = {
  HYDROGEN_COEFFICIENT: 0.05,
  // q = H2 volume generated per Ah; used ONLY for the display-only true
  // hydrogen generation figure (Qh2), NOT the compliance ventilation flow Q
  // (whose 0.05 coefficient already embeds v=24 dilution and s=5 safety).
  HYDROGEN_GENERATION_COEFFICIENT: 0.42e-3,
  MINIMUM_APERTURE_AREA: 100,
  APERTURE_COEFFICIENT: 28,
} as const;

export const GAS_EVOLUTION_CURRENTS: Record<string, Record<string, number>> = {
  VRLA: { Float: 1, Boost: 8 },
  VLA: { Float: 5, Boost: 20 },
  NiCad: { Float: 5, Boost: 50 }, // EN 50272-2:2001 Table 1: I_gas = I_boost 10 × f_g 1 × f_s 5
};

export const HYDROGEN_BATTERY_SPECS: Record<
  string,
  {
    name: string;
    shortName: string;
    description: string;
    gasEmissionLevel: "low" | "moderate" | "high";
    cellVoltage: number;
  }
> = {
  VRLA: {
    name: "VRLA (Valve Regulated Lead Acid)",
    shortName: "VRLA AGM/Gel",
    description: "Sealed, low gas emission",
    gasEmissionLevel: "low",
    cellVoltage: 2.0,
  },
  VLA: {
    name: "VLA (Vented Lead Acid)",
    shortName: "Flooded Lead-Acid",
    description: "Vented, highest gas emission",
    gasEmissionLevel: "high",
    cellVoltage: 2.0,
  },
  NiCad: {
    name: "NiCad (Nickel Cadmium)",
    shortName: "Nickel-Cadmium",
    description: "Industrial, moderate gassing",
    gasEmissionLevel: "moderate",
    cellVoltage: 1.2,
  },
};

export const CHARGING_METHODS_SERVER: Record<
  string,
  { name: string; description: string; gassingMultiplier: number }
> = {
  Float: {
    name: "Float Charging",
    description: "Continuous trickle charge for standby",
    gassingMultiplier: 1.0,
  },
  Boost: {
    name: "Boost Charging",
    description: "High-rate equalization charge",
    gassingMultiplier: 4.0,
  },
};

export const VENTILATION_TYPES_SERVER: Record<
  string,
  { name: string; description: string; enhancementFactor: number }
> = {
  Natural: {
    name: "Natural Ventilation",
    description: "Passive airflow via apertures only",
    enhancementFactor: 1.0,
  },
  Hybrid: {
    name: "Hybrid Ventilation",
    description: "Natural + forced fan system",
    enhancementFactor: 0.7,
  },
};

export const STACK_EFFECT_CONSTANTS = {
  DISCHARGE_COEFFICIENT: 0.61,
  GRAVITY: 9.81,
  AMBIENT_TEMP_K: 293,
  DEFAULT_DELTA_T: 5,
} as const;

export const SAFETY_FACTORS = {
  TARGET_HYDROGEN_CONCENTRATION: 2.0,
  HYDROGEN_LEL: 4.0,
  DESIGN_SAFETY_FACTOR: 1.2,
  MAX_NATURAL_ACH: 10,
} as const;

export const ENVIRONMENTAL_FACTORS = {
  STANDARD_PRESSURE: 101325,
  STANDARD_TEMPERATURE: 20,
  ALTITUDE_CORRECTION_PER_1000M: 0.12,
  TEMPERATURE_CORRECTION_FACTOR: 0.003,
} as const;
