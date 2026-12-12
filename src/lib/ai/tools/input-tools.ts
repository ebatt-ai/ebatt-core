/**
 * AI tool for requesting structured user input via interactive UI cards.
 * Factory pattern: createInputTools(env) returns tool set.
 *
 * This is a pass-through tool — it returns the input params directly
 * as the tool result. No AI call, no D1 query. The card renders
 * the UI and user selections are injected back into chat.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { getTemplate, mergeFields } from './input-templates';

/** Zod schema for a single choice option. */
const choiceOptionSchema = z.object({
  label: z.string().describe('Human-readable option text'),
  value: z.string().describe('Machine-readable value for this option'),
  description: z.string().optional()
    .describe('Optional explanation text shown below the label'),
  allowCustomInput: z.boolean().optional()
    .describe('If true, shows a text field when this option is selected'),
});

/** Zod schema for a form field. */
const fieldSchema = z.object({
  id: z.string().describe('Unique field identifier'),
  label: z.string().describe('Field label text'),
  type: z.enum(['text', 'number', 'select'])
    .describe('Field input type'),
  placeholder: z.string().optional()
    .describe('Placeholder text for the input'),
  options: z.array(z.object({
    label: z.string(),
    value: z.string(),
  })).optional().describe('Options for select-type fields'),
  required: z.boolean().optional()
    .describe('Whether this field must be filled'),
  unit: z.string().optional()
    .describe('Unit label shown after the input (e.g. V, A, hours, °C)'),
  defaultValue: z.string().optional()
    .describe('Default value to pre-fill the field (numbers as strings)'),
  min: z.string().optional()
    .describe('Minimum value hint for number fields (as string)'),
  max: z.string().optional()
    .describe('Maximum value hint for number fields (as string)'),
  step: z.string().optional()
    .describe('Step increment hint for number fields (as string)'),
  validationHint: z.string().optional()
    .describe('Validation hint text shown below the field'),
});

export type ChoiceOption = z.infer<typeof choiceOptionSchema>;
export type FieldSpec = z.infer<typeof fieldSchema>;

/**
 * Format a choice selection into a chat message for injection.
 * Single select: "Selected: {title} = {value}"
 * Multi select: "Selected: {title} = {value1}, {value2}"
 */
export function formatChoiceMessage(
  title: string,
  selections: string[],
): string {
  return `Selected: ${title} = ${selections.join(', ')}`;
}

/**
 * Format field values into a chat message for injection.
 * Output: "Parameters: {title}\n{label} = {value}{unit}\n..."
 */
export function formatFieldMessage(
  title: string,
  fields: Array<{ label: string; value: string; unit?: string }>,
): string {
  const lines = fields
    .filter((f) => f.value !== '')
    .map((f) => `${f.label} = ${f.value}${f.unit ? f.unit : ''}`);
  return `Parameters: ${title}\n${lines.join('\n')}`;
}

/**
 * Create structured input tools with injected env bindings.
 */
export function createInputTools(_env: AIEnv) {
  return {
    requestStructuredInput: tool({
      description:
        'Request structured input from the user via an interactive UI card. Use mode "choice" to present clickable option pills for selecting from predefined choices (e.g., battery chemistry, application type, voltage class). The tool returns the input specification — the UI card handles user interaction.',
      inputSchema: z.object({
        mode: z.enum(['choice', 'fields'])
          .describe('Input mode: "choice" for option selection, "fields" for form fields'),
        title: z.string()
          .describe('Title displayed above the input options'),
        description: z.string().optional()
          .describe('Optional description text below the title'),
        choices: z.array(choiceOptionSchema).optional()
          .describe('Available choices (required for mode "choice")'),
        multiSelect: z.boolean().optional()
          .describe('If true, user can select multiple choices (default: false)'),
        fields: z.array(fieldSchema).optional()
          .describe('Form fields (required for mode "fields" unless template is provided)'),
        template: z.string().optional()
          .describe('Template name to auto-expand predefined fields (e.g. "ieee485_sizing"). Explicit fields override template fields by id.'),
      }),
      execute: async (params) => {
        // If a template is specified, expand it and merge with explicit fields.
        if (params.template) {
          const tmpl = getTemplate(params.template);
          if (tmpl) {
            const baseFields = tmpl.fields;
            const merged = params.fields
              ? mergeFields(baseFields, params.fields)
              : baseFields;
            return { ...params, fields: merged };
          }
          // Unknown template — fall through with whatever fields were provided.
        }
        // Pass-through: return input params directly as tool result.
        // The InputChoiceCard renders the UI and handles user interaction.
        return params;
      },
    }),
  };
}
