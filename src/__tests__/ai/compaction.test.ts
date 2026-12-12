/**
 * EBATT-221 Sprint 2: compaction unit tests (§2.3, FR-mem-3/4).
 * Mocked D1 + mocked `generateText` summariser — exercises the trigger guard,
 * the summarised slice, checkpoint insertion, last_compacted_at stamping,
 * batch-size idempotency, and the log-don't-throw failure contract.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateText } from 'ai';
import {
  extractDecisions,
  FastLaneCompletionError,
  maybeCompactThread,
  summariseThread,
} from '@/lib/ai/chat-store';
import type { AiThreadRow, AiMessageRow, AiThreadCheckpointRow } from '@/lib/ai/chat-store';
import type { D1Database } from '@/lib/cloudflare-types';

vi.mock('ai', () => ({
  generateText: vi.fn(async () => ({ text: 'SUMMARY', finishReason: 'stop' })),
}));

const mockedGenerateText = vi.mocked(generateText);
const NOW = 1_700_000_000;
const FAST_OPTIONS = { anthropic: { thinking: { type: 'adaptive' }, effort: 'high' } };

function thread(overrides: Partial<AiThreadRow> = {}): AiThreadRow {
  return {
    id: 'th-1', tenant_id: 't', user_id: 'u', project_context_id: 'p', status: 'active',
    total_turns: 60, last_compacted_at: null, last_message_at: NOW,
    created_at: NOW, archived_at: null, deleted_at: null, ...overrides,
  };
}

function msg(turn_index: number, role: AiMessageRow['role'] = 'user', text = `m${turn_index}`): AiMessageRow {
  return {
    id: `m-${turn_index}`, thread_id: 'th-1', turn_index, role,
    content_json: JSON.stringify(text), tool_calls_json: null, tool_results_json: null,
    model_id: null, created_at: NOW,
  };
}

interface MockOpts {
  thread?: AiThreadRow | null;
  checkpoint?: AiThreadCheckpointRow | null;
  messages?: AiMessageRow[];
}

/** Build a mocked D1 + an env wrapping it, plus probes for assertions. */
function mockEnv(opts: MockOpts) {
  const preparedSqls: string[] = [];
  const batch = vi.fn(async () => [{ results: [] }, { meta: { changes: 1 } }]);
  const prepare = vi.fn((sql: string) => {
    preparedSqls.push(sql);
    return {
      bind: vi.fn(() => ({
        first: vi.fn(async () => {
          if (sql.includes('FROM ai_thread_checkpoints')) return opts.checkpoint ?? null;
          if (sql.includes('FROM ai_threads')) return opts.thread ?? null;
          return null;
        }),
        all: vi.fn(async () => ({ results: opts.messages ?? [] })),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      })),
    };
  });
  const db = { prepare, batch } as unknown as D1Database;
  const env = { DB: db, ANTHROPIC_API_KEY: 'sk-test' };
  return { env, batch, preparedSqls };
}

describe('maybeCompactThread', () => {
  beforeEach(() => {
    mockedGenerateText.mockClear();
    mockedGenerateText.mockResolvedValue({ text: 'SUMMARY', finishReason: 'stop' } as never);
  });

  it('triggers compaction once total_turns >= 50 with >= 30 uncompacted turns', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1));
    const { env, batch } = mockEnv({ thread: thread({ total_turns: 60 }), checkpoint: null, messages });
    const result = await maybeCompactThread(env, 'th-1');
    expect(result.compacted).toBe(true);
    expect(typeof result.checkpointId).toBe('string');
    expect(batch).toHaveBeenCalledOnce();
  });

  it('calls the summariser with the correct compacted slice (turns 1..total-20)', async () => {
    // total=60, no checkpoint → range = 1 .. 40. Latest 20 (41..60) kept raw.
    const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1, 'user', `turn-${i + 1}`));
    const { env } = mockEnv({ thread: thread({ total_turns: 60 }), checkpoint: null, messages });
    await maybeCompactThread(env, 'th-1');
    expect(mockedGenerateText).toHaveBeenCalledOnce();
    const callArg = mockedGenerateText.mock.calls[0][0] as { prompt: string };
    expect(callArg.prompt).toContain('user: turn-1');
    expect(callArg.prompt).toContain('user: turn-40');
    // The kept-raw tail (turn 41+) must NOT be in the summarised slice.
    expect(callArg.prompt).not.toContain('turn-41');
  });

  it('inserts an ai_thread_checkpoints row with through_turn_index = max(slice)', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1));
    const { env, batch, preparedSqls } = mockEnv({
      thread: thread({ total_turns: 60 }), checkpoint: null, messages,
    });
    await maybeCompactThread(env, 'th-1');
    expect(preparedSqls.some((s) => s.includes('INSERT INTO ai_thread_checkpoints'))).toBe(true);
    expect(batch).toHaveBeenCalledOnce();
  });

  it('updates ai_threads.last_compacted_at on a successful compaction', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1));
    const { env, preparedSqls } = mockEnv({
      thread: thread({ total_turns: 60 }), checkpoint: null, messages,
    });
    await maybeCompactThread(env, 'th-1');
    expect(preparedSqls.some((s) => s.includes('last_compacted_at'))).toBe(true);
  });

  it('is idempotent — no compaction when < 30 uncompacted turns since last checkpoint', async () => {
    // total=60, checkpoint through=40 → 60-40=20 < COMPACTION_BATCH_SIZE(30): no-op.
    const checkpoint: AiThreadCheckpointRow = {
      id: 'cp-1', thread_id: 'th-1', through_turn_index: 40, summary_text: 'prev',
      decisions_json: null, source_turn_count: 40, created_at: NOW,
    };
    const messages = Array.from({ length: 60 }, (_, i) => msg(i + 1));
    const { env, batch } = mockEnv({ thread: thread({ total_turns: 60 }), checkpoint, messages });
    const result = await maybeCompactThread(env, 'th-1');
    expect(result.compacted).toBe(false);
    expect(batch).not.toHaveBeenCalled();
    expect(mockedGenerateText).not.toHaveBeenCalled();
  });

  it('logs and does not throw when the summariser fails', async () => {
    mockedGenerateText.mockRejectedValueOnce(new Error('anthropic 529 overloaded'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1));
    const { env, batch } = mockEnv({ thread: thread({ total_turns: 60 }), checkpoint: null, messages });
    const result = await maybeCompactThread(env, 'th-1');
    expect(result.compacted).toBe(false);
    expect(batch).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe('summariseThread / extractDecisions (EBATT-949)', () => {
  beforeEach(() => {
    mockedGenerateText.mockClear();
    mockedGenerateText.mockResolvedValue({ text: 'SUMMARY', finishReason: 'stop' } as never);
  });

  it.each(['length', 'content-filter'])(
    'summariseThread throws FastLaneCompletionError on a %s finish',
    async (finishReason) => {
      mockedGenerateText.mockResolvedValueOnce({ text: 'partial', finishReason } as never);
      const err = await summariseThread('sk-test', 'transcript').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FastLaneCompletionError);
      expect((err as FastLaneCompletionError).operation).toBe('summarise');
      expect((err as FastLaneCompletionError).finishReason).toBe(finishReason);
    },
  );

  it.each(['length', 'content-filter'])(
    'extractDecisions throws FastLaneCompletionError on a %s finish',
    async (finishReason) => {
      mockedGenerateText.mockResolvedValueOnce({ text: '[]', finishReason } as never);
      const err = await extractDecisions('sk-test', 'transcript').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FastLaneCompletionError);
      expect((err as FastLaneCompletionError).operation).toBe('decisions');
      expect((err as FastLaneCompletionError).finishReason).toBe(finishReason);
    },
  );

  it.each([[''], ['   \n  ']])(
    'summariseThread throws FastLaneCompletionError on empty text with a stop finish',
    async (text) => {
      mockedGenerateText.mockResolvedValueOnce({ text, finishReason: 'stop' } as never);
      const err = await summariseThread('sk-test', 'transcript').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FastLaneCompletionError);
      expect((err as FastLaneCompletionError).emptyText).toBe(true);
    },
  );

  it.each([[''], ['   \n  ']])(
    'extractDecisions throws FastLaneCompletionError on empty text with a stop finish',
    async (text) => {
      mockedGenerateText.mockResolvedValueOnce({ text, finishReason: 'stop' } as never);
      const err = await extractDecisions('sk-test', 'transcript').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(FastLaneCompletionError);
      expect((err as FastLaneCompletionError).operation).toBe('decisions');
      expect((err as FastLaneCompletionError).emptyText).toBe(true);
    },
  );

  it('summariseThread sends the fast lane options and an 8000-token ceiling', async () => {
    await summariseThread('sk-test', 'transcript');
    const callArg = mockedGenerateText.mock.calls[0][0] as {
      providerOptions?: unknown;
      maxOutputTokens?: number;
    };
    expect(callArg.providerOptions).toEqual(FAST_OPTIONS);
    expect(callArg.maxOutputTokens).toBe(8000);
  });

  it('extractDecisions sends the fast lane options and a 4000-token ceiling', async () => {
    await extractDecisions('sk-test', 'transcript');
    const callArg = mockedGenerateText.mock.calls[0][0] as {
      providerOptions?: unknown;
      maxOutputTokens?: number;
    };
    expect(callArg.providerOptions).toEqual(FAST_OPTIONS);
    expect(callArg.maxOutputTokens).toBe(4000);
  });
});

describe('maybeCompactThread with an unusable fast-lane result (EBATT-949)', () => {
  beforeEach(() => {
    mockedGenerateText.mockClear();
    mockedGenerateText.mockResolvedValue({ text: 'SUMMARY', finishReason: 'stop' } as never);
  });

  it.each(['length', 'content-filter'])(
    'does not write a checkpoint and logs ai_thread_compaction_error on a %s finish',
    async (finishReason) => {
      mockedGenerateText.mockResolvedValueOnce({ text: 'partial', finishReason } as never);
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1));
      const { env, batch } = mockEnv({
        thread: thread({ total_turns: 60 }), checkpoint: null, messages,
      });
      const result = await maybeCompactThread(env, 'th-1');
      expect(result.compacted).toBe(false);
      expect(batch).not.toHaveBeenCalled();
      expect(errSpy.mock.calls.some((c) => String(c[0]).includes('ai_thread_compaction_error'))).toBe(true);
      errSpy.mockRestore();
    },
  );

  it('compacts on a later successful call after an unusable result', async () => {
    const messages = Array.from({ length: 40 }, (_, i) => msg(i + 1));
    const { env, batch } = mockEnv({
      thread: thread({ total_turns: 60 }), checkpoint: null, messages,
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedGenerateText.mockResolvedValueOnce({ text: '', finishReason: 'length' } as never);
    const first = await maybeCompactThread(env, 'th-1');
    expect(first.compacted).toBe(false);
    expect(batch).not.toHaveBeenCalled();
    const second = await maybeCompactThread(env, 'th-1');
    expect(second.compacted).toBe(true);
    expect(batch).toHaveBeenCalledOnce();
    errSpy.mockRestore();
  });
});
