/**
 * AI tool definitions for project specification analysis.
 * Factory pattern: createProjectTools(env) returns tool set.
 *
 * Uses generateObject() to extract structured battery system requirements
 * from project specification text via Claude.
 */
import { tool, generateObject } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { createProvider, UTILITY_MODEL } from '../provider';
import { noteModelToolFailure } from '@/lib/ai/tool-failure';

const PROJECT_TYPES = [
  'substation', 'telecom', 'ups', 'data_center', 'industrial', 'renewable', 'other',
] as const;

const SPEC_MODEL = UTILITY_MODEL;
const MAX_OUTPUT_TOKENS = 4096;

/** Zod schema for the structured project requirements output. */
export const projectRequirementsSchema = z.object({
  projectType: z.enum(PROJECT_TYPES),
  dcVoltage: z.number().nullable(),
  backupDuration: z.object({
    hours: z.number(),
    minutes: z.number(),
  }).nullable(),
  continuousLoad: z.object({
    amps: z.number(),
  }).nullable(),
  momentaryLoads: z.array(z.object({
    description: z.string(),
    amps: z.number(),
    durationMs: z.number(),
    startMinute: z.number().optional()
      .describe('Absolute start minute from the beginning of the discharge, when the document states it; omit when it does not'),
  })),
  environment: z.object({
    indoor: z.boolean(),
    temperatureC: z.number().nullable(),
    seismicZone: z.string().nullable(),
  }),
  standards: z.array(z.string()),
  chemistryPreference: z.string().nullable(),
  // EBATT-778 (PRD A2): every chemistry the specification permits, when it permits more than one.
  acceptableChemistries: z.array(z.string()).optional(),
  roomDimensions: z.object({
    lengthM: z.number(),
    widthM: z.number(),
    heightM: z.number(),
  }).nullable(),
  specialRequirements: z.array(z.string()),
  confidence: z.number(),
  missingFields: z.array(z.string()),
});

export type ProjectRequirementsResult = z.infer<typeof projectRequirementsSchema>;

/**
 * Build the project spec extraction prompt from document text and optional context.
 */
export function buildProjectSpecPrompt(params: {
  documentText: string;
  projectType?: string;
}): string {
  const lines: string[] = [
    'You are a battery engineering specialist analyzing a project specification document.',
    'Extract structured battery system requirements from the following text.',
    '',
    '## Instructions',
    '',
    '- Extract all battery-related requirements: DC voltage, backup duration, load profiles, environmental conditions, applicable standards, chemistry preferences, and room dimensions.',
    '- For projectType: classify as substation, telecom, ups, data_center, industrial, renewable, or other based on context clues.',
    '- For backupDuration: convert to hours and minutes (e.g., "4 hours" → {hours: 4, minutes: 0}, "90 minutes" → {hours: 1, minutes: 30}).',
    '- For momentaryLoads: extract any short-duration loads like breaker trips, motor starts, or inrush currents with their amperage, duration in milliseconds, and their start minute when the document states one.',
    '- For standards: list any referenced standards (IEEE 485, EN 50272-2, IEEE 484, NFPA, IEC, etc.).',
    '- For chemistryPreference: set it only when the document names exactly one battery chemistry as required or preferred. When it permits several and prefers none (e.g. "VRLA, VLA or NiCd"), set chemistryPreference to null and list them in acceptableChemistries. When it prefers one and permits others (e.g. "VRLA preferred, VLA acceptable"), set chemistryPreference to the preferred one and list every permitted chemistry in acceptableChemistries.',
    '- For environment: determine indoor/outdoor, extract temperature if mentioned, classify seismic zone if applicable.',
    '- Set confidence between 0.0 (no useful data extracted) and 1.0 (all fields clearly specified).',
    '- List any important fields that could NOT be determined from the text in missingFields (e.g., "DC voltage not specified", "backup duration unclear").',
    '- Use null for fields that cannot be determined. Use empty arrays for lists with no items.',
    '',
  ];

  if (params.projectType) {
    lines.push(`Hint: The user indicated this is a "${params.projectType}" project.`);
    lines.push('');
  }

  lines.push(
    '## Project Specification Text',
    '',
    params.documentText,
  );

  return lines.join('\n');
}

/**
 * Create project analysis tools with injected env bindings.
 * No userId needed — Sprint 1 is stateless extraction only.
 */
export function createProjectTools(env: AIEnv) {
  return {
    analyzeProjectSpec: tool({
      description:
        'Analyze a project specification to extract structured battery system requirements. Takes project description text and extracts DC voltage, backup duration, load profiles, environmental conditions, applicable standards, chemistry preferences, and room dimensions. Returns structured requirements with a confidence score and list of missing fields. Use when users paste or describe a project specification, mention a battery system project, or want to start a new battery design from project requirements.',
      inputSchema: z.object({
        documentText: z.string()
          .describe('Project specification text to analyze — can be pasted text, extracted PDF content, or a project description'),
        projectType: z.enum(PROJECT_TYPES).optional()
          .describe('Optional hint for the project type if known'),
        prePopulatedParams: z.record(z.string(), z.unknown()).optional()
          .describe('Pre-populated parameters from document extraction (EBATT-052). When provided, Claude will focus on extracting only fields not already present, reducing redundant extraction.'),
      }),
      execute: async (params) => {
        try {
          const provider = createProvider(env.ANTHROPIC_API_KEY);

          // Augment prompt with pre-populated context
          let promptParams = params;
          if (params.prePopulatedParams) {
            const preContext = '\n\n## Pre-Populated Parameters (from document extraction)\n\n'
              + 'The following parameters were already extracted from uploaded documents. '
              + 'Focus on extracting any ADDITIONAL information not covered here.\n\n'
              + '```json\n' + JSON.stringify(params.prePopulatedParams, null, 2) + '\n```';
            promptParams = {
              ...params,
              documentText: params.documentText + preContext,
            };
          }

          const prompt = buildProjectSpecPrompt(promptParams);

          const result = await generateObject({
            model: provider(SPEC_MODEL),
            schema: projectRequirementsSchema,
            schemaName: 'ProjectRequirements',
            schemaDescription:
              'Structured battery system requirements extracted from a project specification',
            messages: [{ role: 'user', content: prompt }],
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            // Sonnet 5 runs adaptive thinking when `thinking` is omitted, and thinking
            // tokens share the maxOutputTokens ceiling. Keep it off so the ceiling
            // stays sized for the JSON alone (Sonnet 4.6 behaviour).
            providerOptions: { anthropic: { thinking: { type: 'disabled' } } },
          });

          return result.object;
        } catch (err) {
          return { error: noteModelToolFailure('analyzeProjectSpec', err).sentence };
        }
      },
    }),
  };
}
