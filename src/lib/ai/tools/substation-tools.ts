/**
 * AI tool definitions for substation battery system design.
 * Factory pattern: createSubstationTools(env) returns tool set.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { designSubstationBattery, getStandardLoadProfile } from '@/lib/substation/design-engine';
import { VOLTAGE_CLASSES } from '@/lib/substation/constants';
import type { VoltageClass } from '@/lib/substation/types';

/**
 * Create substation design tools with injected env bindings.
 */
export function createSubstationTools(_env: AIEnv) {
  return {
    designSubstationBattery: tool({
      description:
        'Design a complete battery system for an electrical substation. Accepts the substation voltage class (11kV–500kV), breaker count, and backup time. Returns standard DC load profile (continuous + momentary), IEEE 485 battery sizing result, and substation-specific recommendations. Use this when users ask about substation battery design, sizing, or backup power.',
      inputSchema: z.object({
        voltageClass: z
          .enum(['11kV', '33kV', '66kV', '132kV', '220kV', '500kV'])
          .describe('Substation transmission/distribution voltage class'),
        breakerCount: z
          .number()
          .int()
          .describe('Number of breakers in the substation'),
        backupTimeHours: z
          .number()
          .describe('Required battery backup duration in hours'),
        environment: z
          .enum(['indoor', 'outdoor', 'controlled'])
          .optional()
          .describe('Operating environment (default: indoor)'),
        temperatureCelsius: z
          .number()
          .optional()
          .describe('Ambient temperature in Celsius (default: 25)'),
        designMargin: z
          .number()
          .optional()
          .describe('Design margin multiplier (default: 1.10)'),
        dcSystemVoltageOverride: z
          .number()
          
          .optional()
          .describe('Override default DC system voltage for the voltage class'),
      }),
      execute: async (params) => {
        try {
          const result = designSubstationBattery(params);

          return {
            voltageClass: result.config.voltageClass,
            dcSystemVoltage: result.config.dcSystemVoltage,
            breakerCount: result.config.breakerCount,
            environment: result.config.environment,
            backupTimeHours: result.config.backupTimeHours,
            continuousLoads: {
              protectionRelays: result.loadProfile.continuous.protectionRelays,
              controlCircuits: result.loadProfile.continuous.controlCircuits,
              scadaRtu: result.loadProfile.continuous.scadaRtu,
              emergencyLighting: result.loadProfile.continuous.emergencyLighting,
              alarms: result.loadProfile.continuous.alarms,
              totalA: result.loadProfile.continuous.totalContinuousA,
            },
            momentaryLoads: {
              tripCoilA: result.loadProfile.momentary.tripCoilA,
              closeCoilA: result.loadProfile.momentary.closeCoilA,
              simultaneousBreakers: result.loadProfile.momentary.simultaneousBreakers,
            },
            ieee485: result.ieee485Summary,
            recommendations: result.recommendations,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Substation design failed' };
        }
      },
    }),

    getSubstationLoadProfile: tool({
      description:
        'Look up the standard DC load profile for a substation voltage class. Returns continuous loads (protection relays, control circuits, SCADA, lighting, alarms) and momentary loads (breaker trip/close coils, motor operators) with typical values. Use this when users ask about standard substation loads or want to see the load breakdown before running a full design.',
      inputSchema: z.object({
        voltageClass: z
          .enum(['11kV', '33kV', '66kV', '132kV', '220kV', '500kV'])
          .describe('Substation voltage class to look up'),
      }),
      execute: async (params) => {
        try {
          if (!VOLTAGE_CLASSES.includes(params.voltageClass as VoltageClass)) {
            return { error: `Invalid voltage class: ${params.voltageClass}` };
          }

          const profile = getStandardLoadProfile(params.voltageClass as VoltageClass);

          return {
            voltageClass: profile.voltageClass,
            dcSystemVoltage: profile.dcSystemVoltage,
            defaultBackupTimeHours: profile.defaultBackupTimeHours,
            typicalBreakerRange: profile.typicalBreakerRange,
            continuous: profile.continuous,
            momentary: profile.momentary,
            disclaimer: 'Reference values based on industry practice. Verify against project requirements.',
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Load profile lookup failed' };
        }
      },
    }),
  };
}
