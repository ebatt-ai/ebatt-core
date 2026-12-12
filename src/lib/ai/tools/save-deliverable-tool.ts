/**
 * saveDeliverableToRegister — AI tool (EBATT-214 Sprint 6, wired EBATT-215 Sprint 4).
 *
 * Registered in the chat-route tool map (src/app/api/v1/ai/chat/route.ts)
 * and re-exported from src/lib/ai/tools/index.ts for direct import in tests.
 *
 * Purpose: allow an AI workflow to persist a generated PDF deliverable
 * (hybrid system report, quote, etc.) into the project's doc-register
 * using the Sprint-3 unified save primitive.
 *
 * EBATT-505: an unowned or absent projectId returns buildProjectNotFoundResult —
 * the ownership gate is saveGeneratedDocument's, not this tool's.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import type { ToolActor } from './tool-actor';
import { saveGeneratedDocument, ProjectAccessDeniedError } from '@/lib/doc-register/save';
import { buildProjectNotFoundResult } from './auth-required';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';

const docTypeEnum = z.enum(DOC_TYPES_V2 as unknown as [string, ...string[]]);
const statusEnum = z.enum(['S0', 'S1', 'S2', 'S3', 'S4', 'S5']);

export function createSaveDeliverableTool(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  return {
    saveDeliverableToRegister: tool({
      description:
        "Save a generated PDF deliverable to the project document register. Decodes a base64-encoded PDF and persists it as a new doc_register row (or new revision) under the caller's project. Use when the user says 'save as deliverable', 'save to project', 'attach to project', or when a chat card's Save to Project button is invoked. Returns docRegisterId, docVersionId, revisionLetter, docNumber, sha256.",
      inputSchema: z.object({
        pdfBase64: z.string().min(1).describe('Base64-encoded PDF bytes'),
        projectId: z
          .string()
          .describe("Target project ID (must belong to caller's tenant+user)"),
        docType: docTypeEnum.describe('Document type classifier'),
        title: z
          .string()
          .optional()
          .describe('Optional human-readable title for the document'),
        status: statusEnum
          .optional()
          .default('S0')
          .describe('Initial lifecycle status (default S0)'),
        isProUpgrade: z
          .boolean()
          .optional()
          .describe('True when upgrading a prior draft revision'),
        parentDocRegisterId: z
          .string()
          .optional()
          .describe('When isProUpgrade=true, the parent doc_register row id'),
      }),
      execute: async (params) => {
        if (!userId) {
          return { error: 'Authentication required' };
        }
        if (!env.PROJECT_DOCS) {
          return { error: 'R2 bucket binding missing (PROJECT_DOCS)' };
        }
        try {
          // Decode base64 → ArrayBuffer (CF Workers provides global atob).
          const binary = atob(params.pdfBase64);
          const pdfBytes = new ArrayBuffer(binary.length);
          const view = new Uint8Array(pdfBytes);
          for (let i = 0; i < binary.length; i++) {
            view[i] = binary.charCodeAt(i);
          }

          const result = await saveGeneratedDocument({
            db: env.DB,
            r2: env.PROJECT_DOCS,
            tenantId,
            userId,
            projectId: params.projectId,
            docType: params.docType as Parameters<
              typeof saveGeneratedDocument
            >[0]['docType'],
            pdfBytes,
            status: params.status ?? 'S0',
            isProUpgrade: params.isProUpgrade,
            parentDocRegisterId: params.parentDocRegisterId,
            title: params.title,
          });
          return {
            docRegisterId: result.docRegisterId,
            docVersionId: result.docVersionId,
            revisionLetter: result.revisionLetter,
            docNumber: result.docNumber,
            sha256: result.sha256,
            createdAt: result.createdAt,
          };
        } catch (err) {
          // A denial must be indistinguishable from a project that does not
          // exist (AC#2). The catch-all below would otherwise surface
          // "Save failed: Project not found" — a distinct shape, and a
          // distinct string, from every other tool's denial.
          if (err instanceof ProjectAccessDeniedError) {
            return buildProjectNotFoundResult(params.projectId);
          }
          const message = err instanceof Error ? err.message : String(err);
          return { error: `Save failed: ${message}` };
        }
      },
    }),
  };
}
