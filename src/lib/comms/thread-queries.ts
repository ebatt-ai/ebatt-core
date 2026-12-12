/**
 * D1 CRUD functions for thread and message tables (EBATT-029B Sprint 2).
 * Raw SQL with parameter binding — no ORM.
 * Operates on threads, messages, and message_attachments tables from migration 0020.
 *
 * EBATT-224 Sprint 3 adds {@link settleClarificationThread} — the shared
 * primitive used by the manual settle endpoint and the auto-settle cron.
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type {
  ThreadRow,
  MessageRow,
  MessageAttachmentRow,
  Thread,
  Message,
  ThreadType,
  MessageDirection,
  CommChannel,
  AttachmentRole,
} from './types';
import { saveGeneratedDocument } from '@/lib/doc-register/save';
import {
  renderClarificationTranscriptPdf,
  type TranscriptMessage,
  type TranscriptAttachment,
} from './clarification-transcript-pdf';

// --- Row mapping ---

function mapThreadRow(row: ThreadRow): Thread {
  return {
    id: row.id,
    projectId: row.project_id,
    threadType: row.thread_type as ThreadType,
    subject: row.subject,
    createdAt: row.created_at,
    createdBy: row.created_by,
    settledAt: row.settled_at ?? null,
    settledBy: row.settled_by ?? null,
  };
}

function mapMessageRow(row: MessageRow): Message {
  return {
    id: row.id,
    threadId: row.thread_id,
    projectId: row.project_id,
    direction: row.direction as MessageDirection,
    channel: row.channel as CommChannel,
    fromPartyId: row.from_party_id,
    body: row.body,
    sentAt: row.sent_at,
    createdBy: row.created_by,
    inReplyToMessageId: row.in_reply_to_message_id,
  };
}

// --- Create thread ---

interface CreateThreadInput {
  projectId: string;
  threadType: ThreadType;
  subject: string;
  createdBy: string;
}

/**
 * Create a new communication thread.
 * Returns the thread id.
 */
export async function createThread(
  db: D1Database,
  input: CreateThreadInput
): Promise<string> {
  const threadId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO threads (id, project_id, thread_type, subject, created_by)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(threadId, input.projectId, input.threadType, input.subject, input.createdBy)
    .run();
  return threadId;
}

// --- Get thread ---

/**
 * Get a thread by ID.
 */
export async function getThread(
  db: D1Database,
  threadId: string
): Promise<Thread | null> {
  const row = await db
    .prepare('SELECT * FROM threads WHERE id = ?')
    .bind(threadId)
    .first<ThreadRow>();
  return row ? mapThreadRow(row) : null;
}

// --- Post message ---

interface PostMessageInput {
  threadId: string;
  projectId: string;
  direction: MessageDirection;
  channel: CommChannel;
  fromPartyId: string;
  body: string;
  createdBy: string;
  inReplyToMessageId?: string;
}

/**
 * Post a message to an existing thread.
 * Returns the message id.
 */
export async function postMessage(
  db: D1Database,
  input: PostMessageInput
): Promise<string> {
  const messageId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO messages (id, thread_id, project_id, direction, channel, from_party_id, body, created_by, in_reply_to_message_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      messageId, input.threadId, input.projectId,
      input.direction, input.channel, input.fromPartyId,
      input.body, input.createdBy, input.inReplyToMessageId ?? null
    )
    .run();
  return messageId;
}

// --- Attach revision to message ---

interface AttachRevisionInput {
  messageId: string;
  versionId: string;
  attachmentRole: AttachmentRole;
}

/**
 * Link a document revision (doc_versions.id) to a message.
 * Returns the attachment id.
 */
export async function attachRevision(
  db: D1Database,
  input: AttachRevisionInput
): Promise<string> {
  const attachmentId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO message_attachments (id, message_id, version_id, attachment_role)
       VALUES (?, ?, ?, ?)`
    )
    .bind(attachmentId, input.messageId, input.versionId, input.attachmentRole)
    .run();
  return attachmentId;
}

// --- List messages for thread ---

/**
 * List all messages in a thread, ordered chronologically (oldest first).
 */
export async function listMessages(
  db: D1Database,
  threadId: string
): Promise<Message[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM messages WHERE thread_id = ? ORDER BY sent_at ASC`
    )
    .bind(threadId)
    .all<MessageRow>();
  return (results ?? []).map(mapMessageRow);
}

// --- Settle vendor clarification thread (EBATT-224 Sprint 3, FR-quote-4) ---

export type SettleClarificationOutcome =
  | { kind: 'settled'; docRegisterId: string; settledAt: number }
  | { kind: 'already_settled'; docRegisterId: string | null; settledAt: number }
  | { kind: 'not_found' }
  | { kind: 'wrong_type' }
  | { kind: 'forbidden' };

interface AttachmentJoinRow extends MessageAttachmentRow {
  filename: string | null;
}

export interface SettleClarificationParams {
  db: D1Database;
  r2: R2Bucket;
  threadId: string;
  /** The project owner. Always checked; the document is saved under them (#1373 A1). */
  ownerUserId: string;
  /** The project's tenant; scopes the save, the doc number and the ownership gate. */
  tenantId: string;
  /** Recorded in `threads.settled_by` and the PDF's settled-by line ('system:cron' for the cron). */
  actorId: string;
}

/**
 * Settle a VENDOR_CLARIFICATION thread: render transcript PDF (pdf-lib, #1373
 * R1), persist via saveGeneratedDocument, and mark `settled_at`/`settled_by`. Idempotent —
 * a second call returns `already_settled` without writing.
 *
 * Used by both the manual settle endpoint (POST /api/v1/threads/[id]/settle)
 * and the auto-settle cron, and both pass the project owner. The cron passes
 * the owner and tenant of the thread's own project (read in its LEFT JOIN
 * sweep) with actorId `'system:cron'`, so the ownership check and the save's
 * ownership gate always run and the document is attributed to the owner
 * (#1373 A1).
 */
export async function settleClarificationThread(
  p: SettleClarificationParams,
): Promise<SettleClarificationOutcome> {
  const threadRow = await p.db
    .prepare('SELECT * FROM threads WHERE id = ?')
    .bind(p.threadId)
    .first<ThreadRow>();
  if (!threadRow) return { kind: 'not_found' };
  if (threadRow.thread_type !== 'VENDOR_CLARIFICATION') return { kind: 'wrong_type' };

  if (threadRow.settled_at != null) {
    const existing = await p.db
      .prepare(
        `SELECT id FROM doc_register
          WHERE project_id = ? AND doc_type = 'VENDOR_CLARIFICATION'
          ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(threadRow.project_id)
      .first<{ id: string }>();
    return {
      kind: 'already_settled',
      docRegisterId: existing?.id ?? null,
      settledAt: threadRow.settled_at,
    };
  }

  const owner = await p.db
    .prepare('SELECT id FROM project_contexts WHERE id = ? AND user_id = ?')
    .bind(threadRow.project_id, p.ownerUserId)
    .first<{ id: string }>();
  if (!owner) return { kind: 'forbidden' };

  const messageRowsResult = await p.db
    .prepare(
      `SELECT * FROM messages WHERE thread_id = ? ORDER BY sent_at ASC`,
    )
    .bind(p.threadId)
    .all<MessageRow>();
  const messageRows = messageRowsResult.results ?? [];

  let attachmentRows: AttachmentJoinRow[] = [];
  if (messageRows.length > 0) {
    const placeholders = messageRows.map(() => '?').join(',');
    const attachResult = await p.db
      .prepare(
        `SELECT a.id, a.message_id, a.version_id, a.attachment_role, v.filename
           FROM message_attachments a
           LEFT JOIN doc_versions v ON v.id = a.version_id
          WHERE a.message_id IN (${placeholders})`,
      )
      .bind(...messageRows.map((m) => m.id))
      .all<AttachmentJoinRow>();
    attachmentRows = attachResult.results ?? [];
  }

  const settledAt = Math.floor(Date.now() / 1000);
  const messages: TranscriptMessage[] = messageRows.map((m) => ({
    id: m.id,
    fromPartyId: m.from_party_id,
    direction: m.direction,
    channel: m.channel,
    body: m.body,
    sentAt: m.sent_at,
  }));
  const attachments: TranscriptAttachment[] = attachmentRows.map((a) => ({
    versionId: a.version_id,
    attachmentRole: a.attachment_role,
    filename: a.filename,
  }));

  const { bytes } = await renderClarificationTranscriptPdf({
    threadId: threadRow.id,
    subject: threadRow.subject,
    projectId: threadRow.project_id,
    createdAt: threadRow.created_at,
    createdBy: threadRow.created_by,
    settledAt,
    settledBy: p.actorId,
    messages,
    attachments,
  });
  // Same Uint8Array → ArrayBuffer idiom as src/lib/packages/project-package.ts:104.
  const pdfBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

  const saveResult = await saveGeneratedDocument({
    db: p.db,
    r2: p.r2,
    tenantId: p.tenantId,
    userId: p.ownerUserId,
    projectId: threadRow.project_id,
    docType: 'VENDOR_CLARIFICATION',
    pdfBytes,
    status: 'S3',
    isPro: false,
    title: `Vendor Clarification — ${threadRow.subject}`,
  });

  await p.db
    .prepare(
      `UPDATE threads SET settled_at = ?, settled_by = ?
        WHERE id = ? AND settled_at IS NULL`,
    )
    .bind(settledAt, p.actorId, p.threadId)
    .run();

  return { kind: 'settled', docRegisterId: saveResult.docRegisterId, settledAt };
}
