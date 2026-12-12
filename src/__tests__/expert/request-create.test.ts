/**
 * Unit tests for createExpertRequest (EBATT-225 Sprint 2).
 *
 * 5 cases covering: happy path, insufficient credits, project_code lookup,
 * include-chat-transcript flag, doc_register placeholder shape.
 *
 * Mocks D1 (prepare/bind/first/run/all) and the credit primitives.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/credits/manager', () => ({
  useCreditsForExpertRequest: vi.fn(),
  refundCreditsForExpertRequest: vi.fn(),
  getCreditBalance: vi.fn(),
}));

import { createExpertRequest } from '@/lib/expert/queries';
import {
  useCreditsForExpertRequest,
  getCreditBalance,
} from '@/lib/credits/manager';

const TENANT = 'tenant-x';
const USER = 'user-A';
const PROJECT = 'proj-context-001';
const QUESTION = 'A'.repeat(60);

function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockRun = vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } });
  const mockBind = vi.fn();
  const statement = { bind: mockBind, first: mockFirst, all: mockAll, run: mockRun };
  mockBind.mockReturnValue(statement);
  const db = {
    prepare: vi.fn().mockReturnValue(statement),
    dump: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    exec: vi.fn(),
  };
  return { db, mockFirst, mockAll, mockRun, mockBind };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createExpertRequest', () => {
  it('debits 5 credits, inserts expert_requests + doc_register placeholder, returns ids and remaining balance', async () => {
    const { db, mockFirst } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: 5, remaining_balance: 5, transaction_id: 1,
    });
    // generateDocNumber: project_code lookup, then COUNT(*).
    mockFirst.mockResolvedValueOnce({ project_code: 'PRJ-ABC123' });
    mockFirst.mockResolvedValueOnce({ n: 0 });
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 5, free_credits: 0, purchased_credits: 5,
      used_credits: 5, expired_credits: 0,
    });

    const result = await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION, includeChatTranscript: true },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.creditsCharged).toBe(5);
    expect(result.creditsRemaining).toBe(5);
    expect(result.expertRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.docRegisterPlaceholderId).toMatch(/^[0-9a-f-]{36}$/);

    const queries = db.prepare.mock.calls.map((c: string[]) => c[0]);
    expect(queries.some((q: string) => q.includes('INSERT INTO expert_requests'))).toBe(true);
    expect(queries.some((q: string) => q.includes('INSERT INTO doc_register'))).toBe(true);
    expect(queries.some((q: string) => q.includes('UPDATE expert_requests SET doc_register_id'))).toBe(true);
  });

  it('returns INSUFFICIENT_CREDITS without inserting any rows when debit fails', async () => {
    const { db } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: false, credits_deducted: 0, remaining_balance: 4, error: 'Insufficient credits',
    });

    const result = await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION },
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('INSUFFICIENT_CREDITS');
    expect(result.creditsRemaining).toBe(4);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('persists include_chat_transcript=1 flag when caller opts in', async () => {
    const { db, mockBind, mockFirst } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: 5, remaining_balance: 5, transaction_id: 1,
    });
    mockFirst.mockResolvedValueOnce({ project_code: 'PRJ-ABC123' });
    mockFirst.mockResolvedValueOnce({ n: 0 });
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 5, free_credits: 0, purchased_credits: 5,
      used_credits: 5, expired_credits: 0,
    });

    await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION, includeChatTranscript: true },
    );

    const expertInsertBindCallIdx = db.prepare.mock.calls.findIndex(
      (c: string[]) => c[0].includes('INSERT INTO expert_requests') && c[0].includes('include_chat_transcript'),
    );
    expect(expertInsertBindCallIdx).toBeGreaterThan(-1);
    const bindArgs = mockBind.mock.calls[expertInsertBindCallIdx];
    // include_chat_transcript is the 6th positional bind (id, tenant, user, project, question, INCLUDE_FLAG, credits_charged).
    expect(bindArgs[5]).toBe(1);
  });

  it('persists include_chat_transcript=0 by default', async () => {
    const { db, mockBind, mockFirst } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: 5, remaining_balance: 5, transaction_id: 1,
    });
    mockFirst.mockResolvedValueOnce({ project_code: 'PRJ-ABC123' });
    mockFirst.mockResolvedValueOnce({ n: 0 });
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 5, free_credits: 0, purchased_credits: 5,
      used_credits: 5, expired_credits: 0,
    });

    await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION },
    );

    const expertInsertBindCallIdx = db.prepare.mock.calls.findIndex(
      (c: string[]) => c[0].includes('INSERT INTO expert_requests') && c[0].includes('include_chat_transcript'),
    );
    const bindArgs = mockBind.mock.calls[expertInsertBindCallIdx];
    expect(bindArgs[5]).toBe(0);
  });

  it('inserts placeholder doc_register row with EXPERT_ADVICE / S0 / current_rev=0 / generated doc_number', async () => {
    const { db, mockBind, mockFirst } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: 5, remaining_balance: 5, transaction_id: 1,
    });
    mockFirst.mockResolvedValueOnce({ project_code: 'PRJ-XYZ999' });
    mockFirst.mockResolvedValueOnce({ n: 2 }); // 2 prior EXPERT_ADVICE rows → seq 3
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 5, free_credits: 0, purchased_credits: 5,
      used_credits: 5, expired_credits: 0,
    });

    await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION },
    );

    const docInsertIdx = db.prepare.mock.calls.findIndex(
      (c: string[]) => c[0].includes('INSERT INTO doc_register'),
    );
    expect(docInsertIdx).toBeGreaterThan(-1);
    // The hardcoded SQL string itself encodes 'EXPERT_ADVICE', current_rev=0,
    // current_status='S0' — assert via the prepared SQL.
    const sql = db.prepare.mock.calls[docInsertIdx][0];
    expect(sql).toContain("'EXPERT_ADVICE'");
    expect(sql).toContain("'S0'");
    expect(sql).toContain('0,'); // current_rev=0
    // Bound doc_number is the 4th positional bind (id, tenant, project, DOC_NUMBER, ...)
    const bindArgs = mockBind.mock.calls[docInsertIdx];
    expect(bindArgs[3]).toBe('PRJ-XYZ999-EXPERT_ADVICE-003');
  });

  // EBATT-327 S3b: filing a request stamps stage 6 (Risk) 'touched' on the
  // linked project via applyStageProgress. Its pre-read is the 3rd `.first()`
  // (after generateDocNumber's project_code + COUNT lookups).
  it("stamps stage 6 'touched' on the linked project after create (best-effort emit)", async () => {
    const { db, mockFirst } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: 5, remaining_balance: 5, transaction_id: 1,
    });
    mockFirst.mockResolvedValueOnce({ project_code: 'PRJ-ABC123' }); // doc-number project_code
    mockFirst.mockResolvedValueOnce({ n: 0 });                        // doc-number COUNT
    mockFirst.mockResolvedValueOnce({ stage: 1, stage_statuses_json: '{}' }); // applyStageProgress pre-read
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 5, free_credits: 0, purchased_credits: 5,
      used_credits: 5, expired_credits: 0,
    });

    const result = await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION },
    );

    expect(result.ok).toBe(true);
    const queries = db.prepare.mock.calls.map((c: string[]) => c[0]);
    // The emit issued a monotonic stage/status UPDATE against project_contexts.
    expect(
      queries.some(
        (q: string) =>
          q.includes('UPDATE project_contexts SET') && q.includes('stage = MAX(stage, ?)'),
      ),
    ).toBe(true);
  });

  it('returns ok:true even when the stage-6 emit throws (best-effort — a stamp failure never fails the create)', async () => {
    const { db, mockFirst } = createMockDb();
    vi.mocked(useCreditsForExpertRequest).mockResolvedValueOnce({
      success: true, credits_deducted: 5, remaining_balance: 5, transaction_id: 1,
    });
    mockFirst.mockResolvedValueOnce({ project_code: 'PRJ-ABC123' });
    mockFirst.mockResolvedValueOnce({ n: 0 });
    mockFirst.mockRejectedValueOnce(new Error('stage emit boom')); // applyStageProgress pre-read throws
    vi.mocked(getCreditBalance).mockResolvedValueOnce({
      user_id: USER, total_credits: 5, free_credits: 0, purchased_credits: 5,
      used_credits: 5, expired_credits: 0,
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await createExpertRequest(
      { DB: db as never },
      { tenantId: TENANT, userId: USER, projectContextId: PROJECT, questionBody: QUESTION },
    );

    expect(result.ok).toBe(true);
    expect(errSpy).toHaveBeenCalled(); // structured error logged, failure swallowed
    errSpy.mockRestore();
  });
});
