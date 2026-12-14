/**
 * AI tool definitions for generating clarifying questions
 * about project specifications.
 * Factory pattern: createClarifyingTools(env) returns tool set.
 *
 * Uses generateObject() to produce structured questions with
 * clickable options based on missing/low-confidence requirement fields.
 */
import { tool, generateObject } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { createProvider, UTILITY_MODEL } from '../provider';
import { noteModelToolFailure } from '@/lib/ai/tool-failure';

const SPEC_MODEL = UTILITY_MODEL;
const MAX_OUTPUT_TOKENS = 4096;

/** Zod schema for a single option within a clarifying question. */
export const questionOptionSchema = z.object({
  label: z.string().describe('Human-readable option text'),
  value: z.string().describe('Machine-readable value for this option'),
  allowInput: z.boolean().optional()
    .describe('If true, user can type a custom value instead'),
});

/** Zod schema for a single clarifying question. */
export const clarifyingQuestionSchema = z.object({
  id: z.string().describe('Unique question identifier (e.g., "q_dcVoltage")'),
  text: z.string().describe('The question text to display to the user'),
  type: z.enum(['single_select', 'text_input'])
    .describe('Question type: single_select for radio buttons, text_input for free text'),
  options: z.array(questionOptionSchema)
    .describe('Available answer options (empty for text_input type)'),
  required: z.boolean().describe('Whether this question must be answered'),
  field: z.string()
    .describe('Which requirement field this question fills (e.g., "dcVoltage", "chemistryPreference")'),
});

/** Zod schema for the structured clarifying questions output. */
export const clarifyingQuestionsSchema = z.object({
  questions: z.array(clarifyingQuestionSchema)
    .describe('List of clarifying questions to ask the user'),
});

export type ClarifyingQuestionsResult = z.infer<typeof clarifyingQuestionsSchema>;
export type ClarifyingQuestion = z.infer<typeof clarifyingQuestionSchema>;
export type QuestionOption = z.infer<typeof questionOptionSchema>;

/**
 * Build the clarifying questions prompt from extracted requirements and missing fields.
 */
export function buildClarifyingPrompt(params: {
  requirements: Record<string, unknown>;
  missingFields: string[];
  projectType?: string;
}): string {
  const lines: string[] = [
    'You are a battery engineering specialist generating clarifying questions for a project specification.',
    'Based on the extracted requirements and the list of missing/unclear fields, generate targeted questions to fill gaps.',
    '',
    '## Instructions',
    '',
    '- Generate questions ONLY for the missing or low-confidence fields listed.',
    '- Each question should have 3-5 predefined options plus a "Custom" option with allowInput: true.',
    '- Options should contain domain-appropriate values (standard voltages, common chemistries, typical load ranges).',
    '- For dcVoltage: offer standard DC system voltages (24V, 48V, 110V, 125V, 250V).',
    '- For chemistryPreference: offer VRLA, VLA, LiFePO4, NiCd with brief context.',
    '- For backupDuration: offer common durations (1h, 2h, 4h, 8h).',
    '- For continuousLoad: offer typical ranges based on projectType.',
    '- For roomDimensions: offer "Unknown" option — dimensions can be determined later.',
    '- Set required: true for critical fields (dcVoltage, backupDuration), false for optional fields.',
    '- Generate at most 6 questions — focus on the most important missing information.',
    '- Use clear, concise question text that an engineer would understand.',
    '- The id field should be "q_" + the field name (e.g., "q_dcVoltage").',
    '',
  ];

  if (params.projectType) {
    lines.push(`Project type: "${params.projectType}" — tailor options to this application.`);
    lines.push('');
  }

  lines.push(
    '## Missing Fields',
    '',
    ...params.missingFields.map((f) => `- ${f}`),
    '',
    '## Current Extracted Requirements',
    '',
    '```json',
    JSON.stringify(params.requirements, null, 2),
    '```',
  );

  return lines.join('\n');
}

/**
 * Format selected answers into a human-readable chat message.
 * Used by the ClarifyingQuestionsCard to send answers back to the AI.
 */
export function formatAnswerMessage(
  answers: Record<string, string>,
  questions: ClarifyingQuestion[],
): string {
  const parts: string[] = [];
  for (const q of questions) {
    const answer = answers[q.id];
    if (answer) {
      parts.push(`${q.text} = ${answer}`);
    }
  }
  return `Selected answers: ${parts.join(', ')}`;
}

/**
 * Create clarifying question tools with injected env bindings.
 */
export function createClarifyingTools(env: AIEnv) {
  return {
    askClarifyingQuestions: tool({
      description:
        'Generate clarifying questions for a project specification based on missing or unclear fields. Takes the extracted requirements from analyzeProjectSpec and the list of missing fields, and returns structured questions with clickable options. Use after analyzeProjectSpec returns with missing fields or low confidence scores.',
      inputSchema: z.object({
        requirements: z.record(z.string(), z.unknown())
          .describe('Output from analyzeProjectSpec — the extracted project requirements'),
        missingFields: z.array(z.string())
          .describe('List of missing or unclear fields from the extraction'),
        projectType: z.string().optional()
          .describe('Project type hint for tailoring question options'),
        extractedFields: z.array(z.string()).optional()
          .describe('Field names already confirmed from document extraction (EBATT-052). These fields will be excluded from missingFields to avoid re-asking about known values.'),
      }),
      execute: async (params) => {
        try {
          // Filter out already-extracted fields from missingFields
          let effectiveMissing = params.missingFields;
          if (params.extractedFields && params.extractedFields.length > 0) {
            const extracted = new Set(params.extractedFields);
            effectiveMissing = params.missingFields.filter((f) => !extracted.has(f));
          }

          // If no missing fields remain, no questions needed
          if (effectiveMissing.length === 0) {
            return {
              questions: [],
              message: 'All required fields have been extracted from uploaded documents. No clarifying questions needed.',
            };
          }

          const provider = createProvider(env.ANTHROPIC_API_KEY);
          const prompt = buildClarifyingPrompt({
            ...params,
            missingFields: effectiveMissing,
          });

          const result = await generateObject({
            model: provider(SPEC_MODEL),
            schema: clarifyingQuestionsSchema,
            schemaName: 'ClarifyingQuestions',
            schemaDescription:
              'Structured clarifying questions with clickable options for missing project specification fields',
            messages: [{ role: 'user', content: prompt }],
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            // Sonnet 5 runs adaptive thinking when `thinking` is omitted, and thinking
            // tokens share the maxOutputTokens ceiling. Keep it off so the ceiling
            // stays sized for the JSON alone (Sonnet 4.6 behaviour).
            providerOptions: { anthropic: { thinking: { type: 'disabled' } } },
          });

          return result.object;
        } catch (err) {
          return { error: noteModelToolFailure('askClarifyingQuestions', err).sentence };
        }
      },
    }),
  };
}
