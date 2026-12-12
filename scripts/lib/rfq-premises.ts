/**
 * EBATT-766: premise-complete source data for probes that create sizing RFQs through
 * POST /api/v1/quotes, which refuses a sizing RFQ without its premises (sizing-premises.ts).
 * Values are fixtures, not a sizing: one 2 kW DC load for 240 min.
 */
export const IEEE485_RFQ_SOURCE = {
  calculationType: "ieee485",
  systemVoltage: 48,
  chemistry: "VRLA",
  temperatureFactor: 1,
  agingFactor: 1.25,
  designMarginFactor: 1.1,
  loadProfile: [
    {
      id: 1,
      type: "dc",
      power: 2,
      current: 0,
      startTime: 0,
      endTime: 240,
      duration: 240,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "probe load",
    },
  ],
  durationMinutes: 240,
  endVoltagePerCell: 1.85,
  temperatureC: 25,
} as const;

/** The four DCSC premises, spread into a hand-built dcsc_configurator payload. */
export const DCSC_RFQ_PREMISES = {
  loadProfile: [{ isContinuous: true, powerWatts: 2000, durationMinutes: 240 }],
  durationMinutes: 240,
  temperatureC: 25,
  depthOfDischargePercent: 85,
} as const;

/** A minimal premise-complete DCSC payload for probes that sent no source data. */
export const DCSC_RFQ_SOURCE = {
  calculationType: "dcsc_configurator",
  ...DCSC_RFQ_PREMISES,
} as const;
