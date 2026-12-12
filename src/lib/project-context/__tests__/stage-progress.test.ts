/**
 * EBATT-327 S1 / EBATT-545 — unit tests for applyStageProgress (stage high-water mark only;
 * D5: no status write).
 */
import { describe, it, expect, vi } from 'vitest';
import { applyStageProgress } from '../stage-progress';
import type { D1Database } from '@/lib/cloudflare-types';

// ---------------------------------------------------------------------------
// applyStageProgress — SQL MAX only, via a D1 stub
// ---------------------------------------------------------------------------

function createStub(row: { id: string } | null): {
  db: D1Database;
  prepare: ReturnType<typeof vi.fn>;
  bind: ReturnType<typeof vi.fn>;
  run: ReturnType<typeof vi.fn>;
} {
  const bind = vi.fn().mockReturnThis();
  const first = vi.fn().mockResolvedValue(row);
  const run = vi.fn().mockResolvedValue({ success: true, meta: { changes: 1 } });
  const prepared = { bind, first, run };
  const prepare = vi.fn().mockReturnValue(prepared);
  const db = { prepare } as unknown as D1Database;
  return { db, prepare, bind, run };
}

describe('applyStageProgress', () => {
  it('advances stage via SQL MAX and writes no stage status (case 1)', async () => {
    const { db, prepare, bind } = createStub({ id: 'ctx-1' });

    const ok = await applyStageProgress(db, 'ctx-1', 'user-a', {
      targetStage: 7,
      statuses: { 7: 'complete' },
    });

    expect(ok).toBe(true);
    // one read (pre-read) + one UPDATE
    expect(prepare).toHaveBeenCalledTimes(2);
    const updateSql = prepare.mock.calls[1][0] as string;
    expect(updateSql).toContain('stage = MAX(stage, ?)');
    expect(updateSql).not.toContain('stage_statuses_json');
    expect(bind).toHaveBeenLastCalledWith(7, 'ctx-1', 'user-a');
  });

  it('does not read the dead stage_statuses_json column in the pre-read', async () => {
    const { db, prepare } = createStub({ id: 'ctx-1' });
    await applyStageProgress(db, 'ctx-1', 'user-a', { targetStage: 4 });
    const readSql = prepare.mock.calls[0][0] as string;
    expect(readSql).toContain('FROM project_contexts');
    expect(readSql).not.toContain('stage_statuses_json');
  });

  it('returns false when the row is not found for (id, userId) (case 2)', async () => {
    const { db, prepare, run } = createStub(null);
    const ok = await applyStageProgress(db, 'ctx-x', 'user-a', { targetStage: 4 });
    expect(ok).toBe(false);
    expect(prepare).toHaveBeenCalledTimes(1); // only the read, no UPDATE
    expect(run).not.toHaveBeenCalled();
  });

  it('with only statuses returns true and does not UPDATE (case 3)', async () => {
    const { db, prepare, run } = createStub({ id: 'ctx-1' });
    const ok = await applyStageProgress(db, 'ctx-1', 'user-a', {
      statuses: { 6: 'touched' },
    });
    expect(ok).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(1); // only the read
    expect(run).not.toHaveBeenCalled();
  });

  it('with empty input returns true (row exists) and does not UPDATE (case 4)', async () => {
    const { db, prepare, run } = createStub({ id: 'ctx-1' });
    const ok = await applyStageProgress(db, 'ctx-1', 'user-a', {});
    expect(ok).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(1); // only the read
    expect(run).not.toHaveBeenCalled();
  });
});
