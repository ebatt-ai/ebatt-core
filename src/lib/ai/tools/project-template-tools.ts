/**
 * AI tool for suggesting project templates (EBATT-052 Sprint 3).
 * Pure local data lookup — no external API calls.
 */
import { tool } from 'ai';
import { z } from 'zod';
import {
  getTemplateByType,
  getTemplateSummaries,
  classifyProjectType,
} from '@/lib/project-documents/templates';
import type { ProjectType } from '@/lib/project-documents/types';

/**
 * Create project template tools.
 * No env or userId required — templates are static local data.
 */
export function createProjectTemplateTools() {
  return {
    suggestProjectTemplate: tool({
      description:
        'Suggest a pre-filled project template based on a project description. Returns industry-standard defaults for the detected project type (substation, data center, telecom/UPS, renewable, or general). Use when the user describes a project without uploading documents. Do NOT use when documents have already been uploaded — use interpretProjectDocument instead.',
      inputSchema: z.object({
        projectDescription: z
          .string()
          .describe('User description of their battery project'),
        preferredType: z
          .enum(['substation', 'data_center', 'telecom_ups', 'renewable', 'general'])
          .optional()
          .describe('Explicit project type if the user stated one'),
      }),
      execute: async ({
        projectDescription,
        preferredType,
      }): Promise<Record<string, unknown>> => {
        const detectedType: ProjectType =
          preferredType ?? classifyProjectType(projectDescription);

        const template = getTemplateByType(detectedType);
        const allSummaries = getTemplateSummaries();

        return {
          templateType: template.templateType,
          templateName: template.templateName,
          description: template.description,
          recommendedFor: template.recommendedFor,
          defaults: template.defaults,
          editableFields: template.editableFields,
          detectedFromDescription: !preferredType,
          allTemplates: allSummaries,
        };
      },
    }),
  };
}
