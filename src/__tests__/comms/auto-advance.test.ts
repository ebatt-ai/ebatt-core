/**
 * Unit tests for auto-advance.ts (EBATT-217 Sprint 4).
 *
 * Covers 5 cases per sub-plan §6: happy path S3→S4, pending ack, REJECTED
 * (treated as pending), no APPROVE items, idempotency on S4.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { recomputeTransmittalAutoAdvance } from '@/lib/comms/auto-advance';

const TRANSMITTAL_ID = 'tx-001';
const DOC_ID = 'doc-001';
const VERSION_ID = 'ver-001';
const ITEM_ID = 'item-001';
const ACTOR_ID = 'party-001';
const PROJECT_ID = 'proj-001';
const TENANT_ID = 'tenant-001';

interface QueryHandlers {
  approveItems?: { results: Array<{ id: string; version_id: string }> };
  ackStatuses?: { results: Array<{ ack_status: string }> };
  versionDocs?: { results: Array<{ id: string; doc_id: string }> };
  docMeta?: {
    id: string;
    current_status: string;
    tenant_id: string;
    project_id: string;
  } | null;
  latestEventHash?: { event_hash: string } | null;
}

/**
 * Build a D1 mock whose `prepare(sql).bind(...).first/all` dispatches to the
 * right canned handler by inspecting the SQL fragment.
 */
function createMockDb(handlers: QueryHandlers) {
  const batchSpy = vi.fn().mockResolvedValue([]);
  const prepareSpy = vi.fn((sql: string) => {
    const bind = vi.fn();
    const stmt = {
      bind,
      first: vi.fn(),
      all: vi.fn(),
      run: vi.fn(),
      _sql: sql,
    };
    bind.mockImplementation((..._args: unknown[]) => stmt);

    if (sql.includes("required_action = 'APPROVE'")) {
      stmt.all.mockResolvedValue(handlers.approveItems ?? { results: [] });
    } else if (sql.includes('transmittal_recipients r') && sql.includes('ack_status')) {
      stmt.all.mockResolvedValue(handlers.ackStatuses ?? { results: [] });
    } else if (sql.includes('doc_versions WHERE id IN')) {
      stmt.all.mockResolvedValue(handlers.versionDocs ?? { results: [] });
    } else if (sql.includes('doc_register WHERE id')) {
      stmt.first.mockResolvedValue(handlers.docMeta ?? null);
    } else if (sql.includes('SELECT event_hash FROM revision_events')) {
      stmt.first.mockResolvedValue(handlers.latestEventHash ?? null);
    } else {
      stmt.first.mockResolvedValue(null);
      stmt.all.mockResolvedValue({ results: [] });
    }

    return stmt;
  });

  const db = {
    prepare: prepareSpy,
    batch: batchSpy,
    dump: vi.fn(),
    exec: vi.fn(),
  };
  return { db, batchSpy, prepareSpy };
}

describe('recomputeTransmittalAutoAdvance', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('case 1 — all ACKED, doc.current_status=S3 ⇒ advanced true + batch fires', async () => {
    const { db, batchSpy } = createMockDb({
      approveItems: { results: [{ id: ITEM_ID, version_id: VERSION_ID }] },
      ackStatuses: {
        results: [{ ack_status: 'ACKED' }, { ack_status: 'ACKED' }],
      },
      versionDocs: { results: [{ id: VERSION_ID, doc_id: DOC_ID }] },
      docMeta: {
        id: DOC_ID,
        current_status: 'S3',
        tenant_id: TENANT_ID,
        project_id: PROJECT_ID,
      },
      latestEventHash: null,
    });

    const result = await recomputeTransmittalAutoAdvance(
      db as never,
      TRANSMITTAL_ID,
      ACTOR_ID,
    );

    expect(result.advanced).toBe(true);
    expect(result.docsAdvanced).toEqual([DOC_ID]);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    // Batch contains 2 statements: UPDATE doc_register + INSERT revision_events.
    const batchArg = batchSpy.mock.calls[0][0];
    expect(batchArg).toHaveLength(2);
  });

  it('case 2 — one recipient PENDING ⇒ pending_acks, no batch', async () => {
    const { db, batchSpy } = createMockDb({
      approveItems: { results: [{ id: ITEM_ID, version_id: VERSION_ID }] },
      ackStatuses: {
        results: [{ ack_status: 'ACKED' }, { ack_status: 'PENDING' }],
      },
    });

    const result = await recomputeTransmittalAutoAdvance(
      db as never,
      TRANSMITTAL_ID,
      ACTOR_ID,
    );

    expect(result).toEqual({
      advanced: false,
      docsAdvanced: [],
      reason: 'pending_acks',
    });
    expect(batchSpy).not.toHaveBeenCalled();
  });

  it('case 3 — REJECTED ack treated as pending_acks (not an alternative path)', async () => {
    const { db, batchSpy } = createMockDb({
      approveItems: { results: [{ id: ITEM_ID, version_id: VERSION_ID }] },
      ackStatuses: {
        results: [{ ack_status: 'ACKED' }, { ack_status: 'REJECTED' }],
      },
    });

    const result = await recomputeTransmittalAutoAdvance(
      db as never,
      TRANSMITTAL_ID,
      ACTOR_ID,
    );

    expect(result).toEqual({
      advanced: false,
      docsAdvanced: [],
      reason: 'pending_acks',
    });
    expect(batchSpy).not.toHaveBeenCalled();
  });

  it('case 4 — no APPROVE items ⇒ no_approve_items short-circuit', async () => {
    const { db, batchSpy } = createMockDb({
      approveItems: { results: [] },
    });

    const result = await recomputeTransmittalAutoAdvance(
      db as never,
      TRANSMITTAL_ID,
      ACTOR_ID,
    );

    expect(result).toEqual({
      advanced: false,
      docsAdvanced: [],
      reason: 'no_approve_items',
    });
    expect(batchSpy).not.toHaveBeenCalled();
  });

  it('case 5 — doc already S4 ⇒ already_s4_or_higher, idempotent no-op', async () => {
    const { db, batchSpy } = createMockDb({
      approveItems: { results: [{ id: ITEM_ID, version_id: VERSION_ID }] },
      ackStatuses: {
        results: [{ ack_status: 'ACKED' }, { ack_status: 'ACKED' }],
      },
      versionDocs: { results: [{ id: VERSION_ID, doc_id: DOC_ID }] },
      docMeta: {
        id: DOC_ID,
        current_status: 'S4',
        tenant_id: TENANT_ID,
        project_id: PROJECT_ID,
      },
    });

    const result = await recomputeTransmittalAutoAdvance(
      db as never,
      TRANSMITTAL_ID,
      ACTOR_ID,
    );

    expect(result).toEqual({
      advanced: false,
      docsAdvanced: [],
      reason: 'already_s4_or_higher',
    });
    expect(batchSpy).not.toHaveBeenCalled();
  });
});
