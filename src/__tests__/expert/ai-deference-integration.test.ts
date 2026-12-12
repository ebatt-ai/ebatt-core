/**
 * EBATT-225 Sprint 5 — AI deference integration tests.
 *
 * Covers:
 *   1. assembleProjectContext surfaces a single EXPERT_ADVICE summary verbatim
 *      when the reply body is short enough to fit the 200-token budget.
 *   2. Truncation kicks in for long bodies (>800 chars) — appended ellipsis,
 *      length capped at 801 chars.
 *   3. SQL ordering — only 3 rows returned, newest first; LIMIT 3 is enforced
 *      by the SQL string we issue.
 *   4. serializeCompactHeader injects the deference block + readExpertAdvice
 *      hint when expertAdvice is non-empty.
 *   5. serializeCompactHeader omits the block entirely when expertAdvice=[].
 *   6. readExpertAdvice (EBATT-507): owner happy path returns the full reply
 *      unchanged, binds the tenantId, and runs the ownership check against the
 *      resolved project; a resolution miss never reaches the ownership check.
 *   7. readExpertAdvice (EBATT-507): a same-tenant non-owner and a caller with
 *      no session are denied with the SAME value as an absent id, and the
 *      ownership predicate is the shared verifyProjectContextOwnership helper.
 *   8. DocumentsCard label coverage — DOC_TYPE_V2_LABELS already maps
 *      EXPERT_ADVICE → 'Expert Advice', confirming the existing UI path
 *      renders these rows without a DocumentsCard.tsx code change.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { assembleProjectContext, serializeCompactHeader } from '@/lib/ai/project-context';
import { createExpertAdviceTools } from '@/lib/ai/tools/expert-advice-tools';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { DOC_TYPE_V2_LABELS } from '@/lib/doc-register/types';
import type { ProjectContextSummary } from '@/lib/design-package/types';
import type { AIEnv } from '@/lib/ai/provider';
import type { D1Database } from '@/lib/cloudflare-types';
import { testActor } from '@/__tests__/ai/tools/support/test-actor';

// Pass-through spy (EBATT-507): vi.mock is hoisted and file-wide, so the real
// helper must keep running for every case that asserts on the D1 statements it
// issues; the spy only lets the ownership case observe the call.
vi.mock('@/lib/doc-register/ownership', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/doc-register/ownership')>();
  return { ...actual, verifyProjectContextOwnership: vi.fn(actual.verifyProjectContextOwnership) };
});

interface AdviceRow {
  doc_register_id: string;
  doc_number: string;
  reply_body: string;
  answered_at: number;
}

/**
 * Build a D1 mock that returns a configurable EXPERT_ADVICE join result and
 * empty defaults for the other parallel queries inside assembleProjectContext.
 */
function createMockDb(opts: { advice: AdviceRow[]; capturedSql?: string[]; capturedBinds?: unknown[][] }) {
  const captured = { sql: opts.capturedSql ?? [], binds: opts.capturedBinds ?? [] };
  const mockDb = {
    prepare: vi.fn((sql: string) => {
      captured.sql.push(sql);
      return {
        bind: vi.fn((...args: unknown[]) => {
          captured.binds.push(args);
          return {
            first: vi.fn(async () => {
              if (sql.includes('project_workflows')) {
                return {
                  id: 'wf-001',
                  project_type: 'substation',
                  workflow_state: 'executing',
                  completed_steps: '[]',
                  sizing_result_json: null,
                  spatial_result_json: null,
                };
              }
              return null;
            }),
            all: vi.fn(async () => {
              // Sprint-5 join: doc_register dr JOIN expert_requests er JOIN messages m
              if (sql.includes('expert_requests') && sql.includes('messages')) {
                return { results: opts.advice };
              }
              if (sql.includes('doc_register')) return { results: [] };
              if (sql.includes('design_packages')) return { results: [] };
              if (sql.includes('project_document_uploads')) return { results: [] };
              if (sql.includes('project_knowledge')) return { results: [] };
              return { results: [] };
            }),
            run: vi.fn(async () => ({ meta: { changes: 1 } })),
          };
        }),
      };
    }),
    batch: vi.fn(async (stmts: unknown[]) => stmts.map(() => ({ meta: { changes: 1 } }))),
  } as unknown;
  return { db: mockDb as D1Database, captured };
}

describe('assembleProjectContext — EXPERT_ADVICE injection (Sprint 5)', () => {
  it('surfaces a single advice summary verbatim when within budget', async () => {
    const replyBody = 'Use 12-pulse rectifier per IEEE-485 sec 6.3 and derate float voltage to 2.20 V/cell.';
    const { db } = createMockDb({
      advice: [
        { doc_register_id: 'dr-1', doc_number: 'PRJ-EXPERT_ADVICE-001', reply_body: replyBody, answered_at: 1700001000 },
      ],
    });

    const ctx = await assembleProjectContext(db, 'tenant-A', 'wf-001', 'user-A');

    expect(ctx).not.toBeNull();
    expect(ctx!.expertAdvice).toHaveLength(1);
    expect(ctx!.expertAdvice[0].docRegisterId).toBe('dr-1');
    expect(ctx!.expertAdvice[0].docNumber).toBe('PRJ-EXPERT_ADVICE-001');
    expect(ctx!.expertAdvice[0].answeredAt).toBe(1700001000);
    expect(ctx!.expertAdvice[0].summaryText).toBe(replyBody);
  });

  it('truncates long bodies at ~800 chars and appends an ellipsis', async () => {
    const longBody = 'A'.repeat(1500);
    const { db } = createMockDb({
      advice: [
        { doc_register_id: 'dr-1', doc_number: 'PRJ-EXPERT_ADVICE-001', reply_body: longBody, answered_at: 1700001000 },
      ],
    });

    const ctx = await assembleProjectContext(db, 'tenant-A', 'wf-001', 'user-A');

    expect(ctx!.expertAdvice[0].summaryText.length).toBeLessThanOrEqual(801);
    expect(ctx!.expertAdvice[0].summaryText.endsWith('…')).toBe(true);
  });

  it('issues a LIMIT 3 SQL and orders by answered_at DESC', async () => {
    // The SQL itself enforces LIMIT 3 — we do not need to mock truncation.
    // The mock returns whatever rows we inject; we assert the SQL signature
    // includes both the cap and the ordering clause so a future refactor
    // that drops them will fail this test.
    const { db, captured } = createMockDb({
      advice: [
        { doc_register_id: 'dr-1', doc_number: 'PRJ-EXPERT_ADVICE-005', reply_body: 'newest', answered_at: 1700005000 },
        { doc_register_id: 'dr-2', doc_number: 'PRJ-EXPERT_ADVICE-004', reply_body: 'mid',    answered_at: 1700004000 },
        { doc_register_id: 'dr-3', doc_number: 'PRJ-EXPERT_ADVICE-003', reply_body: 'oldest', answered_at: 1700003000 },
      ],
    });

    const ctx = await assembleProjectContext(db, 'tenant-A', 'wf-001', 'user-A');

    expect(ctx!.expertAdvice).toHaveLength(3);
    const joinSql = captured.sql.find((s) => s.includes('expert_requests') && s.includes('messages'));
    expect(joinSql).toBeDefined();
    expect(joinSql!).toMatch(/ORDER BY[\s\S]*answered_at DESC/);
    expect(joinSql!).toMatch(/LIMIT 3/);
    // Ordering is preserved by the helper as returned by the SQL.
    expect(ctx!.expertAdvice[0].docRegisterId).toBe('dr-1');
    expect(ctx!.expertAdvice[2].docRegisterId).toBe('dr-3');
  });
});

describe('serializeCompactHeader — deference block (Sprint 5)', () => {
  function baseCtx(overrides: Partial<ProjectContextSummary> = {}): ProjectContextSummary {
    return {
      projectId: 'wf-001',
      projectName: 'substation',
      projectType: 'substation',
      phase: 'executing',
      keyParameters: {},
      documentSummary: { total: 0, byType: {}, byStatus: {} },
      packages: [],
      knowledge: [],
      expertAdvice: [],
      ...overrides,
    };
  }

  it('injects the expert-advice deference block when summaries are present', () => {
    const ctx = baseCtx({
      expertAdvice: [
        { docRegisterId: 'dr-1', docNumber: 'PRJ-EXPERT_ADVICE-001', answeredAt: Math.floor(Date.now() / 1000) - 86400 * 2, summaryText: 'Use IEEE-485 sec 6.3.' },
        { docRegisterId: 'dr-2', docNumber: 'PRJ-EXPERT_ADVICE-002', answeredAt: Math.floor(Date.now() / 1000) - 86400 * 5, summaryText: 'Pick a wet-cell battery.' },
      ],
    });

    const header = serializeCompactHeader(ctx);

    expect(header).toContain('Expert advice on this project');
    expect(header).toContain('PRJ-EXPERT_ADVICE-001');
    expect(header).toContain('PRJ-EXPERT_ADVICE-002');
    expect(header).toContain('readExpertAdvice tool to fetch full body');
    // DocumentsCard label coverage — same render path the UI uses.
    expect(DOC_TYPE_V2_LABELS['EXPERT_ADVICE']).toBe('Expert Advice');
  });

  it('omits the deference block entirely when expertAdvice is empty', () => {
    const header = serializeCompactHeader(baseCtx({ expertAdvice: [] }));
    expect(header).not.toContain('Expert advice on this project');
    expect(header).not.toContain('readExpertAdvice');
  });
});

describe('readExpertAdvice tool (Sprint 5 / EBATT-507 ownership)', () => {
  interface DocRow { project_id: string; doc_number: string; reply_body: string; answered_at: number }
  interface Stmt { sql: string; binds: unknown[] }
  type Exec = (input: { docRegisterId: string }, opts?: unknown) => Promise<Record<string, unknown>>;

  const DOC_ROW: DocRow = {
    project_id: 'pc-1',
    doc_number: 'PRJ-EXPERT_ADVICE-001',
    reply_body: 'Full markdown reply body here.',
    answered_at: 1700001000,
  };
  const DENIAL = { ok: false, error: 'expert_advice_not_found' };

  /** Routes on SQL text: the ownership statement gets ownershipRow, anything else docRow. */
  function createMockEnv(opts: { docRow: DocRow | null; ownershipRow: { id: string } | null }): {
    env: AIEnv;
    statements: Stmt[];
  } {
    const statements: Stmt[] = [];
    const env = {
      ANTHROPIC_API_KEY: 'test',
      DB: {
        prepare: vi.fn((sql: string) => {
          const stmt: Stmt = { sql, binds: [] };
          statements.push(stmt);
          return {
            bind: vi.fn((...args: unknown[]) => {
              stmt.binds = args;
              return {
                first: vi.fn(async () => (sql.includes('project_contexts') ? opts.ownershipRow : opts.docRow)),
              };
            }),
          };
        }),
      } as unknown,
    } as AIEnv;
    return { env, statements };
  }

  function run(env: AIEnv, userId: string | undefined, docRegisterId: string): Promise<Record<string, unknown>> {
    const tools = createExpertAdviceTools(env, testActor(userId, 'tenant-A'));
    return (tools.readExpertAdvice.execute as unknown as Exec)({ docRegisterId }, {});
  }

  beforeEach(() => {
    vi.mocked(verifyProjectContextOwnership).mockClear();
  });

  it('returns the full reply to the project owner, binds the tenantId and checks ownership of the resolved project', async () => {
    const { env, statements } = createMockEnv({ docRow: DOC_ROW, ownershipRow: { id: 'pc-1' } });

    const result = await run(env, 'u1', 'dr-1');

    expect(result.ok).toBe(true);
    expect(result.docRegisterId).toBe('dr-1');
    expect(result.docNumber).toBe('PRJ-EXPERT_ADVICE-001');
    expect(result.answeredAt).toBe(1700001000);
    expect(result.replyText).toBe('Full markdown reply body here.');
    expect(result).not.toHaveProperty('project_id');
    // Cross-tenant defense check — the SQL is bound with both ID and tenant.
    expect(statements).toHaveLength(2);
    expect(statements[0].binds).toContain('tenant-A');
    expect(statements[0].binds).toContain('dr-1');
    expect(statements[0].binds).toEqual(['dr-1', 'tenant-A']);
    expect(statements[1].sql).toContain('project_contexts');
    expect(statements[1].binds).toEqual(['pc-1', 'tenant-A', 'u1']);
  });

  it('returns the not-found value when the join finds nothing, without reaching the ownership check', async () => {
    const { env, statements } = createMockEnv({ docRow: null, ownershipRow: { id: 'pc-1' } });

    const result = await run(env, 'u1', 'dr-missing');

    expect(result.ok).toBe(false);
    expect(result.error).toBe('expert_advice_not_found');
    expect(result).toEqual(DENIAL);
    expect(statements).toHaveLength(1);
    expect(verifyProjectContextOwnership).not.toHaveBeenCalled();
  });

  it('denies a same-tenant non-owner without disclosing the reply or the project id', async () => {
    const { env } = createMockEnv({ docRow: DOC_ROW, ownershipRow: null });

    const result = await run(env, 'u2', 'dr-1');

    expect(result).toEqual(DENIAL);
    expect(result).not.toHaveProperty('replyText');
    expect(result).not.toHaveProperty('docNumber');
    expect(Object.values(result)).not.toContain('pc-1');
  });

  it('denies a caller with no session before issuing any D1 statement', async () => {
    for (const userId of [undefined, '']) {
      const { env, statements } = createMockEnv({ docRow: DOC_ROW, ownershipRow: { id: 'pc-1' } });

      const result = await run(env, userId, 'dr-1');

      expect(result).toEqual(DENIAL);
      expect(statements).toHaveLength(0);
      expect(env.DB.prepare).not.toHaveBeenCalled();
    }
  });

  it('returns an identical denial for an absent id, a non-owner and no session (AC#2)', async () => {
    const absent = await run(createMockEnv({ docRow: null, ownershipRow: null }).env, 'u1', 'dr-missing');
    const notOwned = await run(createMockEnv({ docRow: DOC_ROW, ownershipRow: null }).env, 'u2', 'dr-1');
    const noSession = await run(createMockEnv({ docRow: DOC_ROW, ownershipRow: { id: 'pc-1' } }).env, undefined, 'dr-1');

    expect(absent).toEqual(notOwned);
    expect(notOwned).toEqual(noSession);
    expect(Object.keys(absent).sort()).toEqual(['error', 'ok']);
  });

  it('delegates the ownership predicate to verifyProjectContextOwnership with (db, tenantId, projectId, userId)', async () => {
    const { env } = createMockEnv({ docRow: DOC_ROW, ownershipRow: { id: 'pc-1' } });

    await run(env, 'u1', 'dr-1');

    expect(verifyProjectContextOwnership).toHaveBeenCalledTimes(1);
    expect(verifyProjectContextOwnership).toHaveBeenCalledWith(env.DB, 'tenant-A', 'pc-1', 'u1');
  });
});
