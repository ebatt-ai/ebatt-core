/**
 * Zod schemas for Communications & Transmittals API validation (EBATT-029B).
 */
import { z } from 'zod';

const purposeCodeEnum = z.enum(['IFI', 'IFR', 'IFA', 'IFC', 'AS_BUILT']);
const requiredActionEnum = z.enum(['REVIEW', 'APPROVE', 'INFORMATION', 'QUOTATION']);
const deliveryMethodEnum = z.enum(['PORTAL', 'EMAIL']);
const ackStatusEnum = z.enum(['PENDING', 'ACKED', 'REJECTED', 'NO_RESPONSE']);

/** Schema for a single transmittal item. */
const transmittalItemSchema = z.object({
  versionId: z.string().min(1),
  requiredAction: requiredActionEnum,
});

/** Schema for a single transmittal recipient. */
const transmittalRecipientSchema = z.object({
  partyId: z.string().min(1),
  deliveryMethod: deliveryMethodEnum,
});

/** Schema for creating a new transmittal. */
export const createTransmittalSchema = z.object({
  projectId: z.string().min(1),
  subject: z.string().min(1).max(500),
  purposeCode: purposeCodeEnum,
  issuedBy: z.string().min(1),
  dueAckAt: z.number().int().positive().optional(),
  items: z.array(transmittalItemSchema).min(1),
  recipients: z.array(transmittalRecipientSchema).min(1),
});

export type CreateTransmittalInput = z.infer<typeof createTransmittalSchema>;

/** Schema for acknowledging a transmittal. */
export const ackTransmittalSchema = z.object({
  recipientId: z.string().min(1),
  partyId: z.string().min(1),
  ackStatus: ackStatusEnum.refine(
    (v) => v === 'ACKED' || v === 'REJECTED',
    { message: 'ackStatus must be ACKED or REJECTED' }
  ),
  ackNotes: z.string().max(2000).optional(),
});

export type AckTransmittalInput = z.infer<typeof ackTransmittalSchema>;

/** Schema for listing transmittals (query params). */
export const listTransmittalsQuerySchema = z.object({
  projectId: z.string().min(1),
});

export type ListTransmittalsQuery = z.infer<typeof listTransmittalsQuerySchema>;

// --- RFI schemas (Sprint 2) ---

const rfiStatusEnum = z.enum(['OPEN', 'ANSWERED', 'CLOSED', 'VOID']);
const rfiLinkTypeEnum = z.enum(['REFERENCE', 'AFFECTED', 'CLARIFIES']);
const rfiResponseStatusEnum = z.enum(['OFFICIAL', 'DRAFT', 'SUPERSEDED']);
const threadTypeEnum = z.enum([
  'GENERAL', 'RFI', 'TQ', 'TRANSMITTAL_DISCUSSION', 'VENDOR_CLARIFICATION',
]);
const messageDirectionEnum = z.enum(['INBOUND', 'OUTBOUND', 'INTERNAL']);
const commChannelEnum = z.enum(['PORTAL', 'EMAIL', 'SYSTEM']);
const attachmentRoleEnum = z.enum(['ATTACHMENT', 'REFERENCE', 'SUPERSEDED_BY']);

/** Schema for a single RFI document link. */
const rfiLinkSchema = z.object({
  versionId: z.string().min(1),
  linkType: rfiLinkTypeEnum,
});

/** Schema for creating a new RFI. */
export const createRfiSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().min(1).max(500),
  raisedByPartyId: z.string().min(1),
  createdBy: z.string().min(1),
  dueAt: z.number().int().positive().optional(),
  links: z.array(rfiLinkSchema).optional(),
  initialMessage: z.string().min(1).max(10000).optional(),
});

export type CreateRfiInput = z.infer<typeof createRfiSchema>;

/** Schema for transitioning RFI status. */
export const transitionRfiStatusSchema = z.object({
  rfiId: z.string().min(1),
  newStatus: rfiStatusEnum,
});

export type TransitionRfiStatusInput = z.infer<typeof transitionRfiStatusSchema>;

/** Schema for posting a message to a thread. */
export const postMessageSchema = z.object({
  threadId: z.string().min(1),
  projectId: z.string().min(1),
  direction: messageDirectionEnum,
  channel: commChannelEnum,
  fromPartyId: z.string().min(1),
  body: z.string().min(1).max(10000),
  createdBy: z.string().min(1),
  inReplyToMessageId: z.string().min(1).optional(),
});

export type PostMessageInput = z.infer<typeof postMessageSchema>;

/** Schema for attaching a document revision to a message. */
export const attachRevisionSchema = z.object({
  messageId: z.string().min(1),
  versionId: z.string().min(1),
  attachmentRole: attachmentRoleEnum,
});

export type AttachRevisionInput = z.infer<typeof attachRevisionSchema>;

export {
  purposeCodeEnum,
  requiredActionEnum,
  deliveryMethodEnum,
  ackStatusEnum,
  rfiStatusEnum,
  rfiLinkTypeEnum,
  rfiResponseStatusEnum,
  threadTypeEnum,
  messageDirectionEnum,
  commChannelEnum,
  attachmentRoleEnum,
};
