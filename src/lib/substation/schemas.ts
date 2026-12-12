/**
 * Zod validation schemas for substation design API inputs.
 */
import { z } from 'zod';
import { BREAKER_LIMITS, BACKUP_TIME_LIMITS } from './constants';

/** Voltage class enum schema. */
export const voltageClassSchema = z.enum(
  ['11kV', '33kV', '66kV', '132kV', '220kV', '500kV'],
  { message: 'Invalid voltage class. Must be one of: 11kV, 33kV, 66kV, 132kV, 220kV, 500kV' },
);

/** Substation environment schema. */
export const environmentSchema = z.enum(
  ['indoor', 'outdoor', 'controlled'],
  { message: 'Environment must be one of: indoor, outdoor, controlled' },
);

/** Continuous load overrides — all optional positive numbers. */
const continuousLoadOverridesSchema = z.object({
  protectionRelays: z.number().min(0).optional(),
  controlCircuits: z.number().min(0).optional(),
  scadaRtu: z.number().min(0).optional(),
  emergencyLighting: z.number().min(0).optional(),
  alarms: z.number().min(0).optional(),
}).strict().optional();

/** Momentary load overrides — all optional. */
const momentaryLoadOverridesSchema = z.object({
  tripCoilA: z.number().positive().optional(),
  tripCoilDurationMs: z.number().positive().optional(),
  closeCoilA: z.number().positive().optional(),
  closeCoilDurationMs: z.number().positive().optional(),
  motorOperatorA: z.number().min(0).optional(),
  motorOperatorDurationMs: z.number().min(0).optional(),
}).strict().optional();

/** Full substation design input schema for API validation. */
export const substationDesignInputSchema = z.object({
  voltageClass: voltageClassSchema
    .describe('Substation voltage class (11kV–500kV)'),
  breakerCount: z
    .number()
    .int('Breaker count must be an integer')
    .min(BREAKER_LIMITS.MIN, `Breaker count must be at least ${BREAKER_LIMITS.MIN}`)
    .max(BREAKER_LIMITS.MAX, `Breaker count must not exceed ${BREAKER_LIMITS.MAX}`)
    .describe('Number of breakers in the substation'),
  backupTimeHours: z
    .number()
    .min(BACKUP_TIME_LIMITS.MIN, `Backup time must be at least ${BACKUP_TIME_LIMITS.MIN} hour`)
    .max(BACKUP_TIME_LIMITS.MAX, `Backup time must not exceed ${BACKUP_TIME_LIMITS.MAX} hours`)
    .describe('Required battery backup duration in hours'),
  environment: environmentSchema
    .optional()
    .describe('Operating environment (default: indoor)'),
  temperatureCelsius: z
    .number()
    .min(-40, 'Temperature must be at least -40°C')
    .max(60, 'Temperature must not exceed 60°C')
    .optional()
    .describe('Ambient temperature in Celsius (default: 25)'),
  agingFactor: z
    .number()
    .min(1.0, 'Aging factor must be at least 1.0')
    .max(2.0, 'Aging factor must not exceed 2.0')
    .optional()
    .describe('Battery aging factor (default: 1.25)'),
  designMargin: z
    .number()
    .min(1.0, 'Design margin must be at least 1.0')
    .max(2.0, 'Design margin must not exceed 2.0')
    .optional()
    .describe('Design margin multiplier (default: 1.10)'),
  dcSystemVoltageOverride: z
    .number()
    .positive('DC system voltage must be positive')
    .optional()
    .describe('Override default DC system voltage for the voltage class'),
  continuousLoadOverrides: continuousLoadOverridesSchema
    .describe('Override standard continuous loads (partial)'),
  momentaryLoadOverrides: momentaryLoadOverridesSchema
    .describe('Override standard momentary loads (partial)'),
});

export type SubstationDesignInputParsed = z.infer<typeof substationDesignInputSchema>;
