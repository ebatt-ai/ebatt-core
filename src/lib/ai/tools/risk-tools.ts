/**
 * AI tool definitions for battery system design risk assessment.
 * Factory pattern: createRiskTools(env) returns tool set.
 *
 * Uses generateObject() to produce structured risk assessment via Claude.
 * Evaluates 4 risk categories: technical, compliance, safety, operational.
 */
import { tool, generateObject } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { createProvider, UTILITY_MODEL } from '../provider';
import { noteModelToolFailure } from '@/lib/ai/tool-failure';

const RISK_CHEMISTRIES = [
  'VRLA', 'VLA', 'LiFePO4', 'NiCd',
  'Li-ion NMC', 'Li-ion NCA', 'LTO',
] as const;

const APPLICATIONS = [
  'substation', 'telecom', 'ups', 'industrial', 'renewable', 'data_center',
] as const;

const ENVIRONMENTS = ['indoor', 'outdoor', 'controlled'] as const;
const SEISMIC_ZONES = ['none', 'low', 'moderate', 'high'] as const;
const RISK_MODEL = UTILITY_MODEL;
const MAX_OUTPUT_TOKENS = 4096;

/** Zod schema for the structured risk assessment output. */
export const riskAssessmentSchema = z.object({
  overallRiskLevel: z.enum(['low', 'medium', 'high', 'critical']),
  riskScore: z.number(),
  risks: z.array(z.object({
    category: z.enum(['technical', 'compliance', 'safety', 'operational']),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    title: z.string(),
    description: z.string(),
    mitigation: z.string(),
    standardReference: z.string().optional(),
  })),
  complianceChecks: z.array(z.object({
    standard: z.string(),
    status: z.enum(['compliant', 'marginal', 'non_compliant', 'not_evaluated']),
    note: z.string(),
  })),
  recommendations: z.array(z.string()),
  disclaimer: z.string(),
});

export type RiskAssessmentResult = z.infer<typeof riskAssessmentSchema>;

/**
 * Build the risk assessment prompt from design parameters.
 * Enumerates parameters and assessment rules for Claude.
 */
export function buildRiskPrompt(params: Record<string, unknown>): string {
  const lines: string[] = [
    'You are a battery engineering risk assessment specialist.',
    'Evaluate the following battery system design for technical, compliance, safety, and operational risks.',
    '',
    '## Design Parameters',
    '',
  ];

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      lines.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
    }
  }

  lines.push(
    '',
    '## Assessment Rules',
    '',
    '### Risk Categories',
    '- Technical: Undersizing, over-sizing, voltage mismatch, cell count errors, discharge rate limitations, thermal management',
    '- Compliance: IEEE 485 margin adequacy, EN 50272-2 ventilation, IEEE 484 clearances, NEC/NFPA codes',
    '- Safety: Hydrogen accumulation, thermal runaway risk (lithium), seismic vulnerability, arc flash, electrolyte spill',
    '- Operational: Maintenance access, replacement logistics, monitoring, end-of-life disposal, training requirements',
    '',
    '### Scoring',
    '- riskScore: 0-100 where 0 = no risk, 100 = extreme risk',
    '- overallRiskLevel: low (0-25), medium (26-50), high (51-75), critical (76-100)',
    '',
    '### Compliance Checks',
    'Evaluate against applicable standards (mark not_evaluated if insufficient data):',
    '- IEEE 485-2020 (battery sizing for stationary applications)',
    '- EN 50272-2 (hydrogen venting and ventilation)',
    '- IEEE 484 (installation and clearances)',
    '- NFPA 1 / local fire codes',
    '',
    '### Important',
    '- Be specific — reference actual design values vs standard requirements',
    '- Provide actionable mitigation strategies',
    '- Include standard section references where applicable (e.g., "IEEE 485-2020 §6.3")',
    '- Identify 3-8 specific risks based on the design parameters provided',
    '- If parameters are sparse, flag missing information as a risk',
    '- Always include a disclaimer that this is advisory, not a substitute for professional engineering review',
  );

  return lines.join('\n');
}

/**
 * Create risk assessment tools with injected env bindings.
 */
export function createRiskTools(env: AIEnv) {
  return {
    assessDesignRisk: tool({
      description:
        'Assess the design risk of a battery system. Evaluates technical, compliance, safety, and operational risks against IEEE 485, EN 50272-2, and IEEE 484 standards. Returns a structured risk assessment with severity ratings, compliance checks, and actionable mitigation strategies. Use when users ask about battery design risks, system review, design validation, or safety evaluation.',
      inputSchema: z.object({
        chemistry: z.enum(RISK_CHEMISTRIES).describe('Battery chemistry type'),
        systemVoltage: z.number().describe('System DC voltage (V)'),
        capacityAh: z.number().describe('Battery capacity (Ah)'),
        numberOfCells: z.number().int().optional()
          .describe('Number of cells in series'),
        application: z.enum(APPLICATIONS).optional()
          .describe('Application type'),
        environment: z.enum(ENVIRONMENTS).optional()
          .describe('Installation environment'),
        designMargin: z.number().optional()
          .describe('Design margin multiplier (e.g., 1.15 for 15%)'),
        seismicZone: z.enum(SEISMIC_ZONES).optional()
          .describe('Seismic zone classification'),
        temperatureMinC: z.number().optional()
          .describe('Minimum operating temperature (°C)'),
        temperatureMaxC: z.number().optional()
          .describe('Maximum operating temperature (°C)'),
        hasVentilation: z.boolean().optional()
          .describe('Whether ventilation is installed'),
        roomVolume: z.number().optional()
          .describe('Battery room volume (m³)'),
        ieee485Result: z.object({
          recommendedCapacityAh: z.number().optional(),
          minimumCells: z.number().optional(),
          designMargin: z.number().optional(),
        }).optional().describe('IEEE 485 calculation results if available'),
        h2VentingResult: z.object({
          requiredAirflowM3h: z.number().optional(),
          hydrogenConcentrationPercent: z.number().optional(),
          minimumApertureAreaCm2: z.number().optional(),
        }).optional().describe('H2 venting calculation results if available'),
      }),
      execute: async (params) => {
        try {
          const provider = createProvider(env.ANTHROPIC_API_KEY);
          const prompt = buildRiskPrompt(params);

          const result = await generateObject({
            model: provider(RISK_MODEL),
            schema: riskAssessmentSchema,
            schemaName: 'BatteryDesignRiskAssessment',
            schemaDescription:
              'Structured risk assessment for a battery system design',
            messages: [{ role: 'user', content: prompt }],
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            // Sonnet 5 runs adaptive thinking when `thinking` is omitted, and thinking
            // tokens share the maxOutputTokens ceiling. Keep it off so the ceiling
            // stays sized for the JSON alone (Sonnet 4.6 behaviour).
            providerOptions: { anthropic: { thinking: { type: 'disabled' } } },
          });

          return result.object;
        } catch (err) {
          return { error: noteModelToolFailure('assessDesignRisk', err).sentence };
        }
      },
    }),
  };
}
