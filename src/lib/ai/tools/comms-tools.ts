/**
 * AI tool definitions for communications management.
 * Factory pattern: createCommsTools(env, ctx: ToolActor) returns tool set.
 *
 * EBATT-029B Sprint 3 — AI tools #36 (createTransmittal) + #37 (manageRFI).
 * EBATT-514 — manageRFI create/list are ownership-gated through the comms project gate (`src/lib/comms/project-gate.ts`) via createRfiForUser / listRfisForUser.
 * EBATT-523 — manageRFI transition gates the named project, then resolves rfiId inside it via transitionRfiStatusForUser.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import {
  createTransmittal,
  listRfisForUser,
  createRfiForUser,
  transitionRfiStatusForUser,
} from '@/lib/comms';
import { sendTransmittalNotification } from '@/lib/comms/notify';
import type { RfiStatus } from '@/lib/comms';
import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate';
import { buildProjectNotFoundResult } from './auth-required';
import type { ToolActor } from './tool-actor';

/** Tool error for a recipient the query layer rejects (EBATT-506 §4.2 — not collapsed into "Project not found"). */
export const INVALID_RECIPIENT_MESSAGE = 'One or more recipients are not valid for this transmittal';

/** Tool error for an RFI that does not resolve inside the named, owned project (EBATT-523 D-3). Same literal as before EBATT-523. */
export const RFI_NOT_FOUND_MESSAGE = 'RFI not found';

/**
 * Create communications tools with injected env bindings.
 * Requires env.DB for D1 queries and a ToolActor: its userId is the auth context and its
 * tenant feeds the createTransmittal ownership gate (EBATT-506).
 */
export function createCommsTools(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  return {
    createTransmittal: tool({
      description:
        'Issue a formal transmittal to send project documents to recipients. Creates a transmittal record with document items and recipient list. Use when user wants to send documents for review, approval, or information.',
      inputSchema: z.object({
        projectId: z.string().describe('Project context ID'),
        subject: z.string().describe('Transmittal subject line'),
        purposeCode: z
          .enum(['IFI', 'IFR', 'IFA', 'IFC', 'AS_BUILT'])
          .describe('Purpose: IFI=Information, IFR=Review, IFA=Approval, IFC=Construction, AS_BUILT=As-Built'),
        items: z.array(z.object({
          versionId: z.string().describe('Document version ID'),
          requiredAction: z.enum(['REVIEW', 'APPROVE', 'INFORMATION', 'QUOTATION']),
        })).min(1).describe('Document items to transmit'),
        recipients: z.array(z.object({
          partyId: z.string().describe('Recipient party ID'),
          deliveryMethod: z.enum(['PORTAL', 'EMAIL']),
        })).min(1).describe('Recipients of the transmittal'),
        dueAckAt: z.number().optional().describe('Due date for acknowledgment (unix timestamp)'),
      }),
      execute: async (params) => {
        try {
          if (!userId) {
            return { error: 'Authentication required' };
          }

          const result = await createTransmittal(
            env.DB,
            {
              projectId: params.projectId,
              subject: params.subject,
              purposeCode: params.purposeCode,
              issuedBy: userId,
              items: params.items,
              recipients: params.recipients,
              dueAckAt: params.dueAckAt,
            },
            { userId, tenantId },
          );
          if (!result.ok) {
            // Denials never notify: nothing was written.
            return result.reason === 'PROJECT_NOT_FOUND'
              ? buildProjectNotFoundResult(params.projectId)
              : { error: INVALID_RECIPIENT_MESSAGE };
          }
          const transmittalId = result.transmittalId;

          // Fire-and-forget email notification
          sendTransmittalNotification({
            transmittalId,
            subject: params.subject,
            recipientCount: params.recipients.length,
          }).catch(() => {
            // Swallow — notification failure must not block transmittal
          });

          return {
            transmittalId,
            itemCount: params.items.length,
            recipientCount: params.recipients.length,
            purposeCode: params.purposeCode,
          };
        } catch (error) {
          return {
            error: error instanceof Error ? error.message : 'Failed to create transmittal',
          };
        }
      },
    }),

    manageRFI: tool({
      description:
        'Manage Requests for Information (RFIs). Create new RFIs linked to document versions, list RFIs by project/status, or transition RFI status through the lifecycle (OPEN → ANSWERED → CLOSED, or OPEN → VOID).',
      inputSchema: z.object({
        projectId: z.string().describe('Project context ID'),
        action: z
          .enum(['create', 'list', 'transition'])
          .describe('Action: create a new RFI, list RFIs, or transition status'),
        title: z
          .string()
          .optional()
          .describe('RFI title (required for create)'),
        links: z.array(z.object({
          versionId: z.string(),
          linkType: z.enum(['REFERENCE', 'AFFECTED', 'CLARIFIES']),
        })).optional().describe('Document version links (for create)'),
        dueAt: z.number().optional().describe('Due date as unix timestamp (for create)'),
        statusFilter: z
          .enum(['OPEN', 'ANSWERED', 'CLOSED', 'VOID'])
          .optional()
          .describe('Filter RFIs by status (for list)'),
        rfiId: z
          .string()
          .optional()
          .describe('RFI ID (required for transition)'),
        newStatus: z
          .enum(['OPEN', 'ANSWERED', 'CLOSED', 'VOID'])
          .optional()
          .describe('Target status (required for transition)'),
      }),
      execute: async (params) => {
        try {
          if (!userId) {
            return { error: 'Authentication required' };
          }

          switch (params.action) {
            case 'create': {
              if (!params.title) {
                return { error: 'title is required for create' };
              }
              const created = await createRfiForUser(
                env.DB,
                {
                  projectId: params.projectId,
                  title: params.title,
                  // D-1 (EBATT-514 §2.5): the raiser is the authenticated caller,
                  // never a model-supplied id — as the UI does (RaiseRfiModal.tsx:81).
                  raisedByPartyId: userId,
                  createdBy: userId,
                  dueAt: params.dueAt,
                  links: params.links,
                },
                { userId, tenantId },
              );
              if (!created.ok) return buildProjectNotFoundResult(params.projectId);
              return {
                action: 'create',
                rfiId: created.rfiId,
                title: params.title,
                linkCount: params.links?.length ?? 0,
              };
            }

            case 'list': {
              // EBATT-514: uniform AC#2 denial, identical for "not yours" and
              // "does not exist". The query below is scoped too (defence in depth).
              const owns = await verifyCommsProjectOwnership(env.DB, { userId, tenantId }, params.projectId);
              if (!owns) return buildProjectNotFoundResult(params.projectId);

              const rfis = await listRfisForUser(
                env.DB,
                params.projectId,
                { userId, tenantId },
                params.statusFilter as RfiStatus | undefined,
              );
              return {
                action: 'list',
                rfis: rfis.map((r) => ({
                  id: r.id,
                  rfiNo: r.rfiNo,
                  title: r.title,
                  status: r.status,
                  raisedAt: r.raisedAt,
                  dueAt: r.dueAt,
                })),
                count: rfis.length,
              };
            }

            case 'transition': {
              if (!params.rfiId || !params.newStatus) {
                return { error: 'rfiId and newStatus are required for transition' };
              }
              // EBATT-523: the named project first (same AC#2 value as list), then
              // the RFI must resolve inside it for this caller. The query binds
              // both again, so a caller that skips this gate still fails closed.
              const owns = await verifyCommsProjectOwnership(env.DB, { userId, tenantId }, params.projectId);
              if (!owns) return buildProjectNotFoundResult(params.projectId);

              const result = await transitionRfiStatusForUser(
                env.DB,
                {
                  rfiId: params.rfiId,
                  newStatus: params.newStatus as RfiStatus,
                  projectId: params.projectId,
                },
                { userId, tenantId },
              );
              if (!result.ok) {
                return result.reason === 'RFI_NOT_FOUND'
                  ? { error: RFI_NOT_FOUND_MESSAGE }
                  : { error: result.error };
              }
              return {
                action: 'transition',
                rfiId: params.rfiId,
                newStatus: params.newStatus,
              };
            }

            default:
              return { error: `Unknown action: ${params.action}` };
          }
        } catch (error) {
          return {
            error: error instanceof Error ? error.message : 'Failed to manage RFI',
          };
        }
      },
    }),
  };
}
