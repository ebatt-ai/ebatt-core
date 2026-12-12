/**
 * AI tool for suggesting contextual follow-up actions after tool results.
 * Factory pattern: createActionTools(env) returns tool set.
 *
 * No AI call and no D1 query. The result keeps the input's shape (`context` and
 * `actions[]`), but the user-facing text — the context line, every button label
 * and every clicked message — is sanitised at this boundary before the result
 * is streamed and persisted (EBATT-955, #3192). The SuggestedActionsCard
 * renders the UI and user clicks trigger chat messages or URL navigation.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { plainActionLabel, plainLanguageText } from './plain-language';

/** Zod schema for a single suggested action. */
const actionSchema = z.object({
  id: z.string().describe('Unique action identifier'),
  label: z.string().describe(
    'Button text displayed to the user in plain language; never a tool, parameter or code identifier',
  ),
  message: z.string().optional()
    .describe('Chat message to inject when clicked (mutually exclusive with href)'),
  href: z.string().optional()
    .describe('URL to open in a new tab when clicked (mutually exclusive with message)'),
  variant: z.enum(['primary', 'secondary', 'outline']).optional()
    .describe('Button visual style: primary (cyan), secondary (slate), outline (border only). Default: secondary'),
  icon: z.string().optional()
    .describe('Optional Lucide icon name (e.g. "Calculator", "BarChart3")'),
});

export type SuggestedAction = z.infer<typeof actionSchema>;

/**
 * Create action suggestion tools with injected env bindings.
 */
export function createActionTools(_env: AIEnv) {
  return {
    suggestNextActions: tool({
      description:
        'Suggest 2-4 contextual follow-up actions to the user after completing a tool call. Each action is rendered as a clickable button. Use "message" for actions that trigger another tool call, "href" for navigation to another page.',
      inputSchema: z.object({
        context: z.string().describe(
          'Brief explanation of what was just completed and why these actions are relevant, in plain language; never a tool or parameter name',
        ),
        actions: z.array(actionSchema)
          .describe('2-4 suggested follow-up actions'),
      }),
      execute: async (params) => {
        // Keep the pass-through shape, but sanitise the user-facing text at the
        // boundary: this result is streamed to the card and persisted in the turn,
        // so a model-authored tool/parameter name must never reach it (EBATT-955, #3192).
        // A clicked `message` becomes the user's visible chat bubble
        // (suggested-actions-card.tsx:61-62), so it is sanitised too (operator amendment 3).
        return {
          ...params,
          context: plainLanguageText(params.context),
          actions: params.actions.map((action) => {
            const { message } = action;
            return {
              ...action,
              label: plainActionLabel(action.label),
              ...(typeof message === 'string' ? { message: plainLanguageText(message) } : {}),
            };
          }),
        };
      },
    }),
  };
}
