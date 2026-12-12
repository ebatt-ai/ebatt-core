/**
 * IEEE 485-2020 Battery Specifications
 * Aging factors, efficiency, DOD limits, and temperature constants.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { IEEE485BatteryType } from "../../shared/types";

export const BATTERY_SPECS: Record<
  IEEE485BatteryType,
  {
    agingFactor: number;
    maxDOD: number;
    peukertN: number;
    efficiency: number;
    name: string;
    referenceTemp: number;
    peukertTempCoef: number;
  }
> = {
  vrla: {
    agingFactor: 1.25,
    maxDOD: 0.7,
    peukertN: 1.15,
    efficiency: 0.95,
    name: "VRLA",
    referenceTemp: 25,
    peukertTempCoef: 0.0004,
  },
  vla: {
    agingFactor: 1.25,
    maxDOD: 0.8,
    peukertN: 1.12,
    efficiency: 0.93,
    name: "VLA (Flooded)",
    referenceTemp: 25,
    peukertTempCoef: 0.0003,
  },
  lithium: {
    agingFactor: 1.1,
    maxDOD: 0.9,
    peukertN: 1.05,
    efficiency: 0.98,
    name: "Lithium-Ion",
    referenceTemp: 25,
    peukertTempCoef: 0.0001,
  },
  nicad: {
    agingFactor: 1.2,
    maxDOD: 0.85,
    peukertN: 1.08,
    efficiency: 0.92,
    name: "NiCad",
    referenceTemp: 25,
    peukertTempCoef: 0.0002,
  },
};

export const CELL_VOLTAGES: Record<IEEE485BatteryType, number> = {
  lithium: 3.2,
  nicad: 1.2,
  vrla: 2.0,
  vla: 2.0,
};

export const TEMPERATURE_CONSTANTS = {
  REFERENCE_TEMP: 25,
  CORRECTION_COEFFICIENT: 0.01,
  MIN_OPERATING_TEMP: -40,
  MAX_OPERATING_TEMP: 60,
} as const;
