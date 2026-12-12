/**
 * TypeScript types for Communications & Transmittals (EBATT-029B).
 * Mirrors D1 schema from migration 0020.
 */

/** Thread types for communications. */
export type ThreadType =
  | 'GENERAL'
  | 'RFI'
  | 'TQ'
  | 'TRANSMITTAL_DISCUSSION'
  | 'VENDOR_CLARIFICATION';

/** Message direction. */
export type MessageDirection = 'INBOUND' | 'OUTBOUND' | 'INTERNAL';

/** Communication channel. */
export type CommChannel = 'PORTAL' | 'EMAIL' | 'SYSTEM';

/** Transmittal purpose codes. */
export type PurposeCode = 'IFI' | 'IFR' | 'IFA' | 'IFC' | 'AS_BUILT';

/** Required action per transmittal item. */
export type RequiredAction = 'REVIEW' | 'APPROVE' | 'INFORMATION' | 'QUOTATION';

/** Delivery method. */
export type DeliveryMethod = 'PORTAL' | 'EMAIL';

/** Acknowledgment status. */
export type AckStatus = 'PENDING' | 'ACKED' | 'REJECTED' | 'NO_RESPONSE';

/** RFI status. */
export type RfiStatus = 'OPEN' | 'ANSWERED' | 'CLOSED' | 'VOID';

/** Attachment role — how a document revision relates to a message. */
export type AttachmentRole = 'ATTACHMENT' | 'REFERENCE' | 'SUPERSEDED_BY';

/** RFI link type — how an RFI relates to a document revision. */
export type RfiLinkType = 'REFERENCE' | 'AFFECTED' | 'CLARIFIES';

/** RFI response status. */
export type RfiResponseStatus = 'OFFICIAL' | 'DRAFT' | 'SUPERSEDED';

// --- D1 Row types ---

export interface ThreadRow {
  id: string;
  project_id: string;
  thread_type: string;
  subject: string;
  created_at: number;
  created_by: string;
  /** EBATT-224: nullable until thread is settled. */
  settled_at: number | null;
  /** EBATT-224: actor who settled the thread. `'system:cron'` for auto-settle. */
  settled_by: string | null;
}

export interface MessageRow {
  id: string;
  thread_id: string;
  project_id: string;
  direction: string;
  channel: string;
  from_party_id: string;
  body: string;
  sent_at: number;
  created_by: string;
  in_reply_to_message_id: string | null;
}

export interface MessageAttachmentRow {
  id: string;
  message_id: string;
  version_id: string;
  attachment_role: string;
}

export interface TransmittalRow {
  id: string;
  project_id: string;
  transmittal_no: string;
  subject: string;
  purpose_code: string;
  issued_at: number;
  issued_by: string;
  cover_message_id: string | null;
  due_ack_at: number | null;
}

export interface TransmittalItemRow {
  id: string;
  transmittal_id: string;
  version_id: string;
  required_action: string;
}

export interface TransmittalRecipientRow {
  id: string;
  transmittal_id: string;
  party_id: string;
  delivery_method: string;
  delivered_at: number | null;
}

export interface TransmittalAckRow {
  id: string;
  recipient_id: string;
  ack_status: string;
  acked_at: number | null;
  acked_by: string | null;
  ack_notes: string | null;
}

export interface RfiRow {
  id: string;
  project_id: string;
  rfi_no: string;
  thread_id: string;
  title: string;
  status: string;
  raised_by_party_id: string;
  raised_at: number;
  due_at: number | null;
  closed_at: number | null;
}

export interface RfiLinkRow {
  id: string;
  rfi_id: string;
  version_id: string;
  link_type: string;
}

export interface RfiResponseRow {
  id: string;
  rfi_id: string;
  message_id: string;
  responded_at: number;
  responded_by_party_id: string;
  response_status: string;
}

// --- Mapped API types ---

export interface Transmittal {
  id: string;
  projectId: string;
  transmittalNo: string;
  subject: string;
  purposeCode: PurposeCode;
  issuedAt: number;
  issuedBy: string;
  dueAckAt: number | null;
  items: TransmittalItem[];
  recipients: TransmittalRecipient[];
}

export interface TransmittalItem {
  id: string;
  versionId: string;
  requiredAction: RequiredAction;
}

export interface TransmittalRecipient {
  id: string;
  partyId: string;
  deliveryMethod: DeliveryMethod;
  deliveredAt: number | null;
  ackStatus: AckStatus;
  ackedAt: number | null;
}

export interface RfiLink {
  id: string;
  versionId: string;
  linkType: RfiLinkType;
}

export interface RfiResponse {
  id: string;
  messageId: string;
  respondedAt: number;
  respondedByPartyId: string;
  responseStatus: RfiResponseStatus;
}

export interface Rfi {
  id: string;
  projectId: string;
  rfiNo: string;
  threadId: string;
  title: string;
  status: RfiStatus;
  raisedByPartyId: string;
  raisedAt: number;
  dueAt: number | null;
  closedAt: number | null;
  links: RfiLink[];
  responses: RfiResponse[];
}

export interface Thread {
  id: string;
  projectId: string;
  threadType: ThreadType;
  subject: string;
  createdAt: number;
  createdBy: string;
  /** EBATT-224: nullable until settled. */
  settledAt: number | null;
  /** EBATT-224: actor who settled. `'system:cron'` for auto-settle. */
  settledBy: string | null;
}

export interface Message {
  id: string;
  threadId: string;
  projectId: string;
  direction: MessageDirection;
  channel: CommChannel;
  fromPartyId: string;
  body: string;
  sentAt: number;
  createdBy: string;
  inReplyToMessageId: string | null;
}
