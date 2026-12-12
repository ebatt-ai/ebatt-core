/**
 * Zod validation schemas for Hybrid Simulation API (EBATT-101).
 */

import { z } from 'zod';

/** Topology 3 carries the inverter-charger; the inverter limit applies only there (EBATT-685 A3) */
const PV_BATTERY_TOPOLOGY = 3;

/**
 * Most discharge points (currents/times pairs) a simulation accepts. The form allows 10 rows
 * (MAX_DISCHARGE_ROWS in BatteryInputPanel.tsx) and the auto-sizer sends 5; 50 leaves headroom and
 * gives zod 4 a maximum, so an oversized array is refused with one issue instead of one per element
 * (EBATT-BUGFIX-2299).
 */
export const MAX_DISCHARGE_POINTS = 50;

/** Schema for creating a new simulation via POST. */
export const createSimulationSchema = z.object({
  topology: z.number().int().min(1).max(4),
  controlMode: z.number().int().min(1).max(4).default(1),
  latitude: z.number().min(-90).max(90),
  seed: z.number().int().optional(),
  projectWorkflowId: z.string().optional(),
  load: z.object({
    summerLoad: z.array(z.number()).length(24),
    winterLoad: z.array(z.number()).length(24),
    summerSigma: z.number().min(0),
    winterSigma: z.number().min(0),
    hemisphere: z.enum(['north', 'south']),
    window: z
      .object({
        powerKw: z.number().positive(),
        startHour: z.number().int().min(0).max(23),
        endHour: z.number().int().min(0).max(23),
      })
      .refine((w) => w.startHour !== w.endHour, {
        message: 'window startHour and endHour must differ',
      })
      .optional(),
  }),
  pv: z.object({
    monthlyKtm: z.array(z.number()).length(12),
    ambientTemp: z.array(z.number()).length(12),
    kE: z.number().min(0).max(1),
    kM: z.number().min(0).max(1),
    pStc: z.number().positive(),
    pInv: z.number().positive(),
    gamma: z.number(),
    effPv: z.number().min(0).max(1),
    pvCoupling: z.enum(['AC', 'DC']),
    tilt: z.number().min(0).max(90),
    azimuth: z.number().min(0).max(360),
    albedo: z.number().min(0).max(1),
  }).optional(),
  battery: z.object({
    nBatt: z.number().int().positive(),
    vDc: z.number().positive(),
    currents: z.array(z.number()).min(1).max(MAX_DISCHARGE_POINTS),
    times: z.array(z.number()).min(1).max(MAX_DISCHARGE_POINTS),
    socMin: z.number().min(0).max(1),
    socCyc: z.number().min(0).max(1),
    soc0: z.number().min(0).max(1),
    effConv: z.number().min(0).max(1),
    pSet: z.number(),
    tSet: z.tuple([z.number(), z.number()]),
    ratedAh: z.number().positive().optional(),
    ratedKwh: z.number().positive().optional(),
  }).refine((b) => b.ratedAh === undefined || b.ratedKwh === undefined, {
    message: 'Give ratedAh or ratedKwh, not both',
    path: ['ratedKwh'],
  }).optional(),
  generator: z.object({
    nGen: z.number().int().positive(),
    pGen: z.number().positive(),
    lMin: z.number().min(0).max(1),
    eFuel: z.number().positive(),
    chgEff: z.number().min(0).max(1),
    cFuel: z.number().min(0),
  }).optional(),
  inverter: z.object({ continuousW: z.number().positive() }).optional(),
}).refine(
  (b) => !b.inverter || (b.topology === PV_BATTERY_TOPOLOGY && b.pv?.pvCoupling === 'DC'),
  {
    message: 'inverter applies to PV-Battery topology (3) with DC-coupled PV only',
    path: ['inverter'],
  },
);

export type CreateSimulationBody = z.infer<typeof createSimulationSchema>;

/** Schema for GET list query params. */
export const simulationQuerySchema = z.object({
  projectWorkflowId: z.string().optional(),
});
