/**
 * AI tool definitions for document register management.
 * Factory pattern: createDocRegisterTools(env, ctx: ToolActor) returns tool set.
 *
 * EBATT-029A Sprint 3 — AI tool #35.
 *
 * EBATT-504 + EBATT-513: every action is ownership-gated by ONE check above the
 * switch (an action added to the enum later is gated by construction), and every
 * read/write below it is ownership-scoped at the query layer as well.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { listRegisterForUser, transitionDocStatus } from '@/lib/doc-register';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { verifyEventChainForUser } from '@/lib/doc-register/event-ledger';
import type { DocRegisterEntry, TransitionResult, DocStatus } from '@/lib/doc-register/types';
import { buildProjectNotFoundResult } from './auth-required';
import type { ToolActor } from './tool-actor';

/** Slim document shape for token efficiency. */
function slimDoc(doc: DocRegisterEntry): Record<string, unknown> {
  return {
    id: doc.id,
    docNumber: doc.docNumber,
    title: doc.title,
    docType: doc.docType,
    originator: doc.originator,
    currentRev: doc.currentRev,
    currentStatus: doc.currentStatus,
  };
}

/**
 * Create document register tools with injected env bindings.
 * Requires env.DB for D1 queries and the ToolActor's userId/tenant for ownership verification.
 */
export function createDocRegisterTools(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  return {
    manageDocumentRegister: tool({
      description:
        'Manage the project document register. List documents, transition document status (S0 Draft → S1 IFR → S2 IFA → S3 IFC → S4 As-Built → S5 Archived), or verify the event chain integrity. Use when user asks about document status, register, or wants to advance a document through the review lifecycle.',
      inputSchema: z.object({
        projectId: z.string().describe('Project workflow ID'),
        action: z
          .enum(['list', 'transition', 'verify_chain'])
          .describe('Action to perform on the document register'),
        docId: z
          .string()
          .optional()
          .describe('Document ID (required for transition)'),
        targetStatus: z
          .enum(['S0', 'S1', 'S2', 'S3', 'S4', 'S5'])
          .optional()
          .describe('Target status (required for transition)'),
      }),
      execute: async (params) => {
        try {
          if (!userId) {
            return { error: 'Authentication required' };
          }

          // EBATT-504 / EBATT-513: uniform AC#2 denial — identical for "not yours"
          // and "does not exist", for EVERY action. Kept above the switch so a new
          // action cannot skip it. The queries below are scoped too (defence in depth).
          const owns = await verifyProjectContextOwnership(env.DB, tenantId, params.projectId, userId);
          if (!owns) return buildProjectNotFoundResult(params.projectId);

          switch (params.action) {
            case 'list': {
              const documents = await listRegisterForUser(env.DB, tenantId, params.projectId, userId);
              return {
                action: 'list',
                documents: documents.map(slimDoc),
                count: documents.length,
              };
            }

            case 'transition': {
              if (!params.docId) {
                return { error: 'docId is required for transition action' };
              }
              if (!params.targetStatus) {
                return { error: 'targetStatus is required for transition action' };
              }

              const result: TransitionResult = await transitionDocStatus(
                env.DB,
                tenantId,
                params.docId,
                params.projectId,
                params.targetStatus as DocStatus,
                userId,
              );

              return {
                action: 'transition',
                success: result.success,
                docId: params.docId,
                targetStatus: params.targetStatus,
                error: result.error,
              };
            }

            case 'verify_chain': {
              const verification = await verifyEventChainForUser(
                env.DB,
                tenantId,
                params.projectId,
                userId,
              );
              return {
                action: 'verify_chain',
                valid: verification.valid,
                eventsChecked: verification.eventsChecked,
                brokenAt: verification.brokenAt,
              };
            }
          }
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : 'Document register operation failed',
          };
        }
      },
    }),
  };
}
