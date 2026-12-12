/** The method label this build writes. No ADR governs UPS duty yet; this spec defines UPS-1. */
export const UPS_METHOD_VERSION = "UPS-1" as const;
export type UpsMethodVersion = typeof UPS_METHOD_VERSION;

/** The envelope's metadata.standard for this method. */
export const UPS_STANDARD_LABEL = `${UPS_METHOD_VERSION} (eBatt method)`;

/** Every factor says whether the caller supplied it (the ADR-077 convention). */
export type UpsFactorSource = "default" | "entered";

export interface UpsFactor<T = number> {
  value: T;
  source: UpsFactorSource;
}

/** The product's stored discharge window; null = not stored, so the check is "not checked". */
export interface UpsDischargeWindow {
  minC: number | null;
  maxC: number | null;
}

/** The printed CP row the method used. */
export interface UpsTableEntry {
  durationMinutes: number;
  endVoltageV: number;
  valueW: number;
  temperatureC: number;
  lifeBasis: "BOL";
}

export interface UpsTemperatureBasis {
  designTemperatureC: number;
  tableTemperatureC: 25;
  dischargeWindowMinC: number | null;
  dischargeWindowMaxC: number | null;
  /** "ok" only when both stored bounds exist and the design temperature is inside them. */
  windowCheck: "ok" | "not-checked";
}

export interface UpsSizingResult {
  methodVersion: UpsMethodVersion;
  duty: { loadKw: number; durationMinutes: number; endVoltageV: number };
  modules: number;
  tableEntry: UpsTableEntry;
  modulePowerAtEndOfLifeW: number;
  factors: {
    designMargin: UpsFactor;
    endOfLifeFraction: UpsFactor;
  };
  temperatureBasis: UpsTemperatureBasis;
  /** Always present: the BOL/EOL sentence is unconditional (OD-U2). */
  provisional: string;
}
