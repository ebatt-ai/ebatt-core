/**
 * Unit tests for thread/message CRUD queries (EBATT-029B Sprint 2).
 * 6 test cases covering thread creation, message posting,
 * revision attachment, message listing, and Zod validation.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  createThread,
  getThread,
  postMessage,
  attachRevision,
  listMessages,
} from '@/lib/comms/thread-queries';
import { postMessageSchema, attachRevisionSchema } from '@/lib/comms/schemas';

// --- D1 mock helper (same pattern as Sprint 1) ---

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn();
  const mockBind = vi.fn();

  const statement = {
    bind: mockBind,
    first: mockFirst,
    all: mockAll,
    run: mockRun,
  };

  mockBind.mockReturnValue(statement);

  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };

  return { db, mockFirst, mockAll, mockRun, mockBind };
}

const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const THREAD_ID = 'thread-001';
const MESSAGE_ID = 'msg-001';
const VERSION_ID = 'ver-001';

describe('createThread', () => {
  it('should create a general thread with subject', async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ success: true });

    const id = await createThread(db as never, {
      projectId: PROJECT_ID,
      threadType: 'GENERAL',
      subject: 'Project kickoff discussion',
      createdBy: USER_ID,
    });

    expect(typeof id).toBe('string');
    expect(id.length).toBe(36);

    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(prepareArgs.some((q: string) => q.includes('INSERT INTO threads'))).toBe(true);
  });
});

describe('getThread', () => {
  it('should return thread by ID', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({
      id: THREAD_ID, project_id: PROJECT_ID,
      thread_type: 'GENERAL', subject: 'Test thread',
      created_at: 1700000100, created_by: USER_ID,
    });

    const thread = await getThread(db as never, THREAD_ID);

    expect(thread).not.toBeNull();
    expect(thread!.threadType).toBe('GENERAL');
    expect(thread!.subject).toBe('Test thread');
    expect(thread!.projectId).toBe(PROJECT_ID);
  });
});

describe('postMessage', () => {
  it('should add message to thread with direction and channel', async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ success: true });

    const id = await postMessage(db as never, {
      threadId: THREAD_ID,
      projectId: PROJECT_ID,
      direction: 'OUTBOUND',
      channel: 'PORTAL',
      fromPartyId: 'party-001',
      body: 'Please clarify the cable routing.',
      createdBy: USER_ID,
    });

    expect(typeof id).toBe('string');
    expect(id.length).toBe(36);

    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(prepareArgs.some((q: string) => q.includes('INSERT INTO messages'))).toBe(true);
  });
});

describe('attachRevision', () => {
  it('should link message to doc_versions.id with role', async () => {
    const { db, mockRun } = createMockDb();
    mockRun.mockResolvedValueOnce({ success: true });

    const id = await attachRevision(db as never, {
      messageId: MESSAGE_ID,
      versionId: VERSION_ID,
      attachmentRole: 'ATTACHMENT',
    });

    expect(typeof id).toBe('string');
    expect(id.length).toBe(36);

    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(prepareArgs.some((q: string) => q.includes('INSERT INTO message_attachments'))).toBe(true);
  });
});

describe('listMessages', () => {
  it('should return messages for thread in chronological order', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'msg-001', thread_id: THREAD_ID, project_id: PROJECT_ID,
          direction: 'OUTBOUND', channel: 'PORTAL',
          from_party_id: 'party-001', body: 'First message',
          sent_at: 1700000100, created_by: USER_ID,
          in_reply_to_message_id: null,
        },
        {
          id: 'msg-002', thread_id: THREAD_ID, project_id: PROJECT_ID,
          direction: 'INBOUND', channel: 'PORTAL',
          from_party_id: 'party-002', body: 'Reply message',
          sent_at: 1700000200, created_by: 'user-002',
          in_reply_to_message_id: 'msg-001',
        },
      ],
    });

    const messages = await listMessages(db as never, THREAD_ID);

    expect(messages).toHaveLength(2);
    expect(messages[0].sentAt).toBeLessThan(messages[1].sentAt);
    expect(messages[0].direction).toBe('OUTBOUND');
    expect(messages[1].direction).toBe('INBOUND');
    expect(messages[1].inReplyToMessageId).toBe('msg-001');

    // Verify ORDER BY sent_at ASC in SQL
    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(prepareArgs.some((q: string) => q.includes('ORDER BY sent_at ASC'))).toBe(true);
  });
});

describe('Zod validation (thread/message)', () => {
  it('should reject postMessage with empty body', () => {
    const result = postMessageSchema.safeParse({
      threadId: THREAD_ID,
      projectId: PROJECT_ID,
      direction: 'OUTBOUND',
      channel: 'PORTAL',
      fromPartyId: 'party-001',
      body: '',
      createdBy: USER_ID,
    });
    expect(result.success).toBe(false);
  });

  it('should reject attachRevision with invalid role', () => {
    const result = attachRevisionSchema.safeParse({
      messageId: MESSAGE_ID,
      versionId: VERSION_ID,
      attachmentRole: 'INVALID_ROLE',
    });
    expect(result.success).toBe(false);
  });

  it('should accept valid postMessage input', () => {
    const result = postMessageSchema.safeParse({
      threadId: THREAD_ID,
      projectId: PROJECT_ID,
      direction: 'OUTBOUND',
      channel: 'PORTAL',
      fromPartyId: 'party-001',
      body: 'Test message body',
      createdBy: USER_ID,
    });
    expect(result.success).toBe(true);
  });
});
