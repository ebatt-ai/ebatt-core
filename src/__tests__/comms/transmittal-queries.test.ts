/**
 * Unit tests for transmittal CRUD queries (EBATT-029B Sprint 1).
 * 55 it()/it.each() blocks (72 tests once the it.each rows expand) covering
 * create, list, get, ack, numbering, and validation, plus the EBATT-506
 * createTransmittal ownership gate (Q1–Q6), versionId caller-ownership
 * resolution (V1–V8, RV1–RV5) and partyId shape + existence validation
 * (P1–P10, VR1–VR7), plus isPartyToRfiProject (H1–H4, EBATT-638). The ownership
 * primitive is mocked so its argument order and namespace are pinned here; the
 * version resolver and the recipient validator are NOT mocked — they run for
 * real over the mock DB's all().
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/doc-register/ownership', () => ({
  verifyProjectWorkflowOwnership: vi.fn(),
  verifyProjectContextOwnership: vi.fn(),
}));

import {
  verifyProjectWorkflowOwnership,
  verifyProjectContextOwnership,
} from '@/lib/doc-register/ownership';
import {
  createTransmittal,
  assignTransmittalNo,
  listTransmittals,
  getTransmittal,
  ackTransmittal,
} from '@/lib/comms/transmittal-queries';
import { createTransmittalSchema, ackTransmittalSchema } from '@/lib/comms/schemas';
import {
  resolveCallerOwnedVersions,
  allVersionsCallerOwned,
  VERSION_RESOLUTION_CHUNK_SIZE,
  validateRecipients,
  isRecipientShapeValid,
  RECIPIENT_EXISTENCE_CHUNK_SIZE,
  EMAIL_PARTY_MAX_LENGTH,
  isPartyToRfiProject,
} from '@/lib/comms/transmittal-authz';

// --- D1 mock helper ---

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

/** Queue one resolution result: the caller owns exactly these version ids. */
function ownVersions(mockAll: ReturnType<typeof vi.fn>, ids: string[]): void {
  mockAll.mockResolvedValueOnce({ results: ids.map((id) => ({ id })), success: true, meta: {} });
}

/** Queue one manufacturers existence result: exactly these ids exist. */
function existingManufacturers(mockAll: ReturnType<typeof vi.fn>, ids: number[]): void {
  mockAll.mockResolvedValueOnce({ results: ids.map((id) => ({ id })), success: true, meta: {} });
}

const PROJECT_ID = 'proj-001';
const USER_ID = 'user-001';
const VERSION_ID = 'ver-001';
const PARTY_ID = 'party-001';
const EMAIL_PARTY_ID = 'reviewer@example.com';
const PORTAL_MANUFACTURER_ID = 42;
const RECIPIENT_ID = 'recip-001';
const TENANT_ID = 'tenant-506';
const CTX = { userId: USER_ID, tenantId: TENANT_ID };

// EBATT-781 Sprint 4: the comms gate asserts project_contexts; the workflow primitive is never called.
const mockOwns = vi.mocked(verifyProjectContextOwnership);
const mockWorkflowOwns = vi.mocked(verifyProjectWorkflowOwnership);

const VALID_INPUT = {
  projectId: PROJECT_ID,
  subject: 'Design Package Issue 1',
  purposeCode: 'IFR' as const,
  issuedBy: USER_ID,
  items: [{ versionId: VERSION_ID, requiredAction: 'REVIEW' as const }],
  recipients: [{ partyId: EMAIL_PARTY_ID, deliveryMethod: 'EMAIL' as const }],
};

describe('createTransmittal', () => {
  beforeEach(() => {
    mockOwns.mockReset();
    mockWorkflowOwns.mockReset();
    mockOwns.mockResolvedValue(true);
  });

  it('should create transmittal + items + recipients + acks in batch', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);

    // assignTransmittalNo: no existing transmittals
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const result = await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(typeof result.transmittalId).toBe('string');
    expect(result.transmittalId.length).toBe(36); // UUID format
    expect(db.batch).toHaveBeenCalledTimes(1);

    // 1 transmittal + 1 item + 1 recipient + 1 ack = 4 statements
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(4);
  });

  it('should create correct number of statements for multiple items and recipients', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, ['ver-001', 'ver-002']);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const input = {
      ...VALID_INPUT,
      items: [
        { versionId: 'ver-001', requiredAction: 'REVIEW' as const },
        { versionId: 'ver-002', requiredAction: 'APPROVE' as const },
      ],
      recipients: [
        { partyId: String(PORTAL_MANUFACTURER_ID), deliveryMethod: 'PORTAL' as const },
        { partyId: 'reviewer2@example.com', deliveryMethod: 'EMAIL' as const },
      ],
    };
    existingManufacturers(mockAll, [PORTAL_MANUFACTURER_ID]);

    const result = await createTransmittal(db as never, input, CTX);
    expect(result.ok).toBe(true);

    // 1 transmittal + 2 items + 2 recipients + 2 acks = 7
    const batchArg = db.batch.mock.calls[0][0];
    expect(batchArg).toHaveLength(7);
  });

  // --- EBATT-506 ownership gate ---

  it('Q1: should admit the owner and write exactly one batch', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 3 });

    const result = await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(result).toEqual({ ok: true, transmittalId: expect.any(String) });
    expect(db.batch).toHaveBeenCalledOnce();
  });

  it('Q2: should return PROJECT_NOT_FOUND for a non-owner and write nothing', async () => {
    const { db } = createMockDb();
    mockOwns.mockResolvedValue(false);

    const result = await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(result).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('Q3: should return the same value for a nonexistent project as for an unowned one', async () => {
    const { db } = createMockDb();
    mockOwns.mockResolvedValue(false);

    const unowned = await createTransmittal(db as never, VALID_INPUT, CTX);
    const nonexistent = await createTransmittal(
      db as never,
      { ...VALID_INPUT, projectId: 'proj-does-not-exist' },
      CTX,
    );

    expect(nonexistent).toEqual(unowned);
    expect(nonexistent).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('Q4: should not consume a transmittal number on denial', async () => {
    const { db, mockFirst } = createMockDb();
    mockOwns.mockResolvedValue(false);

    await createTransmittal(db as never, VALID_INPUT, CTX);

    // The gate is mocked, so any prepare() here would be assignTransmittalNo's COUNT.
    expect(db.prepare).not.toHaveBeenCalled();
    expect(mockFirst).not.toHaveBeenCalled();
  });

  it('Q5: should call the project_contexts gate with (db, tenantId, projectId, userId)', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(mockOwns).toHaveBeenCalledOnce();
    expect(mockOwns).toHaveBeenCalledWith(db, 'tenant-506', PROJECT_ID, USER_ID);
    expect(mockWorkflowOwns).not.toHaveBeenCalled();
  });

  it('Q5b: should refuse a project_workflows id with PROJECT_NOT_FOUND and no batch (EBATT-781)', async () => {
    const { db } = createMockDb();
    mockOwns.mockResolvedValue(false);
    mockWorkflowOwns.mockResolvedValue(true);

    const result = await createTransmittal(db as never, { ...VALID_INPUT, projectId: 'pw-781' }, CTX);

    expect(result).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(mockOwns).toHaveBeenCalledWith(db, TENANT_ID, 'pw-781', USER_ID);
    expect(mockWorkflowOwns).not.toHaveBeenCalled();
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('Q6: should run the gate before transmittal numbering on the owner path', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(mockOwns.mock.invocationCallOrder[0]).toBeLessThan(
      db.prepare.mock.invocationCallOrder[0],
    );
  });
});

// --- EBATT-506 Sprint 3: versionId caller-ownership ---

/** SQL text of every prepare() call, in call order. */
function preparedSql(db: ReturnType<typeof createMockDb>['db']): string[] {
  return db.prepare.mock.calls.map((c: unknown[]) => String(c[0]));
}

/** invocationCallOrder of the first prepare() whose SQL contains `fragment`. */
function prepareOrder(db: ReturnType<typeof createMockDb>['db'], fragment: string): number {
  const idx = preparedSql(db).findIndex((sql) => sql.includes(fragment));
  expect(idx).toBeGreaterThanOrEqual(0);
  return db.prepare.mock.invocationCallOrder[idx];
}

const TWO_ITEMS = [
  { versionId: 'ver-001', requiredAction: 'REVIEW' as const },
  { versionId: 'ver-002', requiredAction: 'APPROVE' as const },
];

describe('createTransmittal — versionId caller-ownership (EBATT-506 Sprint 3)', () => {
  beforeEach(() => {
    mockOwns.mockReset();
    mockWorkflowOwns.mockReset();
    mockOwns.mockResolvedValue(true);
  });

  it('V1: should admit when every versionId resolves to a caller-owned project', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, ['ver-001', 'ver-002']);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const result = await createTransmittal(db as never, { ...VALID_INPUT, items: TWO_ITEMS }, CTX);

    expect(result).toEqual({ ok: true, transmittalId: expect.any(String) });
    expect(db.batch).toHaveBeenCalledOnce();
  });

  it('V2: should deny the whole call when one version belongs to another user', async () => {
    const { db, mockAll } = createMockDb();
    // The SQL's pc.user_id = ? predicate excluded ver-other.
    ownVersions(mockAll, ['ver-001']);
    const items = [TWO_ITEMS[0], { versionId: 'ver-other', requiredAction: 'REVIEW' as const }];

    const result = await createTransmittal(db as never, { ...VALID_INPUT, items }, CTX);

    expect(result).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('V3: should return the project-denial value for a nonexistent version', async () => {
    const other = createMockDb();
    ownVersions(other.mockAll, ['ver-001']);
    const otherUsers = await createTransmittal(
      other.db as never,
      { ...VALID_INPUT, items: [TWO_ITEMS[0], { versionId: 'ver-other', requiredAction: 'REVIEW' as const }] },
      CTX,
    );

    const { db, mockAll } = createMockDb();
    ownVersions(mockAll, []);
    const nonexistent = await createTransmittal(db as never, VALID_INPUT, CTX);

    mockOwns.mockResolvedValue(false);
    const projectDenied = await createTransmittal(createMockDb().db as never, VALID_INPUT, CTX);

    expect(nonexistent).toEqual(otherUsers);
    expect(nonexistent).toEqual(projectDenied);
    expect(nonexistent).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('V4: should resolve duplicate versionIds once but still store one item per input', async () => {
    const { db, mockFirst, mockAll, mockBind } = createMockDb();
    ownVersions(mockAll, ['ver-001', 'ver-002']);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });
    const items = [TWO_ITEMS[0], TWO_ITEMS[0], TWO_ITEMS[1]];

    const result = await createTransmittal(db as never, { ...VALID_INPUT, items }, CTX);

    expect(result.ok).toBe(true);
    expect(mockBind.mock.calls[0]).toEqual([TENANT_ID, TENANT_ID, USER_ID, 'ver-001', 'ver-002']);
    // 1 transmittal + 3 items + 1 recipient + 1 ack
    expect(db.batch.mock.calls[0][0]).toHaveLength(1 + 3 + 2 * 1);
  });

  it('V5: should run gate, then resolution, then numbering, then the batch', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    await createTransmittal(db as never, VALID_INPUT, CTX);

    const resolution = prepareOrder(db, 'FROM doc_versions');
    const numbering = prepareOrder(db, 'COUNT(*)');
    expect(mockOwns.mock.invocationCallOrder[0]).toBeLessThan(resolution);
    expect(resolution).toBeLessThan(numbering);
    expect(numbering).toBeLessThan(db.batch.mock.invocationCallOrder[0]);
  });

  it('V6: should not consume a transmittal number or prepare an INSERT on a version shortfall', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, []);

    await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(mockFirst).not.toHaveBeenCalled();
    expect(preparedSql(db).some((sql) => sql.includes('COUNT(*)') || sql.includes('INSERT'))).toBe(false);
  });

  it('V7: should resolve through doc_register -> project_contexts with (tenant, tenant, user) binds', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    ownVersions(mockAll, []);

    await createTransmittal(db as never, VALID_INPUT, CTX);

    const sql = preparedSql(db).find((q) => q.includes('FROM doc_versions dv')) ?? '';
    expect(sql).toContain('JOIN doc_register dr ON dr.id = dv.doc_id');
    expect(sql).toContain('JOIN project_contexts pc ON pc.id = dr.project_id');
    expect(sql).toContain('dr.tenant_id = ?');
    expect(sql).toContain('pc.tenant_id = ?');
    expect(sql).toContain('pc.user_id = ?');
    expect(sql).not.toContain('project_workflows');
    expect(mockBind.mock.calls[0].slice(0, 3)).toEqual(['tenant-506', 'tenant-506', 'user-001']);
  });

  it('V8: should not issue a version query when the project gate denies', async () => {
    const { db, mockAll } = createMockDb();
    mockOwns.mockResolvedValue(false);

    await createTransmittal(db as never, VALID_INPUT, CTX);

    expect(mockAll).not.toHaveBeenCalled();
  });
});

describe('resolveCallerOwnedVersions (EBATT-506 §4.3)', () => {
  const ids = (n: number): string[] =>
    Array.from({ length: n }, (_, i) => `ver-${String(i).padStart(3, '0')}`);

  it('RV1: should split 60 distinct ids into 50 + 10 and return the union', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    ownVersions(mockAll, ['ver-000', 'ver-049']);
    ownVersions(mockAll, ['ver-055']);

    const owned = await resolveCallerOwnedVersions(db as never, CTX, ids(60));

    expect(db.prepare).toHaveBeenCalledTimes(2);
    expect(mockBind.mock.calls[0]).toHaveLength(3 + 50);
    expect(mockBind.mock.calls[1]).toHaveLength(3 + 10);
    expect(mockBind.mock.calls[1].slice(3)).toEqual(ids(60).slice(50));
    expect(owned).toEqual(new Set(['ver-000', 'ver-049', 'ver-055']));
  });

  it('RV2: should use one statement at exactly the chunk size and two just above it', async () => {
    const atCap = createMockDb();
    ownVersions(atCap.mockAll, []);
    await resolveCallerOwnedVersions(atCap.db as never, CTX, ids(VERSION_RESOLUTION_CHUNK_SIZE));
    expect(atCap.db.prepare).toHaveBeenCalledTimes(1);

    const overCap = createMockDb();
    ownVersions(overCap.mockAll, []);
    ownVersions(overCap.mockAll, []);
    await resolveCallerOwnedVersions(overCap.db as never, CTX, ids(VERSION_RESOLUTION_CHUNK_SIZE + 1));
    expect(overCap.db.prepare).toHaveBeenCalledTimes(2);
  });

  it('RV3: should return an empty set without querying for empty input', async () => {
    const { db } = createMockDb();

    const owned = await resolveCallerOwnedVersions(db as never, CTX, []);

    expect(owned.size).toBe(0);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('RV4: should treat an absent results array as no owned versions', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ success: true, meta: {} });

    const owned = await resolveCallerOwnedVersions(db as never, CTX, ['ver-001']);

    expect(owned.size).toBe(0);
  });

  it('RV5: allVersionsCallerOwned should be false on a shortfall and true when all are owned', async () => {
    const short = createMockDb();
    ownVersions(short.mockAll, ['ver-001']);
    expect(await allVersionsCallerOwned(short.db as never, CTX, ['ver-001', 'ver-002'])).toBe(false);

    const all = createMockDb();
    ownVersions(all.mockAll, ['ver-001', 'ver-002']);
    expect(await allVersionsCallerOwned(all.db as never, CTX, ['ver-001', 'ver-002'])).toBe(true);
  });
});

// --- EBATT-506 Sprint 4: partyId shape + existence ---

/** bind() args of the first prepare() whose SQL contains `fragment` (every prepare is bound once). */
function bindFor(
  db: ReturnType<typeof createMockDb>['db'],
  mockBind: ReturnType<typeof vi.fn>,
  fragment: string,
): unknown[] {
  const idx = preparedSql(db).findIndex((sql) => sql.includes(fragment));
  expect(idx).toBeGreaterThanOrEqual(0);
  return mockBind.mock.calls[idx];
}

function hasManufacturerQuery(db: ReturnType<typeof createMockDb>['db']): boolean {
  return preparedSql(db).some((sql) => sql.includes('FROM manufacturers'));
}

const portal = (partyId: string) => ({ partyId, deliveryMethod: 'PORTAL' as const });
const email = (partyId: string) => ({ partyId, deliveryMethod: 'EMAIL' as const });
const EMAIL_DOMAIN = 'b@example.com';
/** Exactly EMAIL_PARTY_MAX_LENGTH chars — the largest accepted address. */
const EMAIL_AT_CAP = 'a'.repeat(EMAIL_PARTY_MAX_LENGTH - EMAIL_DOMAIN.length) + EMAIL_DOMAIN;
/** One char over the cap. */
const EMAIL_OVER_CAP = 'a'.repeat(EMAIL_PARTY_MAX_LENGTH - EMAIL_DOMAIN.length + 1) + EMAIL_DOMAIN;

const BAD_PORTAL_IDS = [
  'party-001', '', '12a', '1.5', '-3', '007', '0', ' 12', '12 ', '1e3', '0x1A', '9007199254740993',
];
const BAD_EMAILS = ['42', 'not-an-email', 'a@b', 'x@y.com\r\nBcc: z@w.com', 'Name <a@b.com>', EMAIL_OVER_CAP];

describe('createTransmittal — partyId shape + existence (EBATT-506 Sprint 4)', () => {
  beforeEach(() => {
    mockOwns.mockReset();
    mockWorkflowOwns.mockReset();
    mockOwns.mockResolvedValue(true);
  });

  it('P1: should admit a PORTAL recipient that exists in manufacturers, bound as a number', async () => {
    const { db, mockFirst, mockAll, mockBind } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    existingManufacturers(mockAll, [PORTAL_MANUFACTURER_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [portal('42')] }, CTX,
    );

    expect(result).toEqual({ ok: true, transmittalId: expect.any(String) });
    expect(db.batch).toHaveBeenCalledOnce();
    const binds = bindFor(db, mockBind, 'FROM manufacturers');
    expect(binds).toEqual([42]);
    expect(typeof binds[0]).toBe('number');
  });

  it('P2: should return INVALID_RECIPIENT for an absent PORTAL id and use no number', async () => {
    const { db, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    existingManufacturers(mockAll, []);

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [portal('42')] }, CTX,
    );

    expect(result).toEqual({ ok: false, reason: 'INVALID_RECIPIENT' });
    expect(db.batch).not.toHaveBeenCalled();
    expect(preparedSql(db).some((sql) => sql.includes('COUNT(*)') || sql.includes('INSERT'))).toBe(false);
  });

  it.each(BAD_PORTAL_IDS)('P3: should reject PORTAL partyId %j without a manufacturers query', async (partyId) => {
    const { db, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [portal(partyId)] }, CTX,
    );

    expect(result).toEqual({ ok: false, reason: 'INVALID_RECIPIENT' });
    expect(hasManufacturerQuery(db)).toBe(false);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it.each(['reviewer@example.com', 'first.last+tag@sub.example.co.uk'])(
    'P4: should admit EMAIL partyId %j with no manufacturers query',
    async (partyId) => {
      const { db, mockFirst, mockAll } = createMockDb();
      ownVersions(mockAll, [VERSION_ID]);
      mockFirst.mockResolvedValueOnce({ cnt: 0 });

      const result = await createTransmittal(
        db as never, { ...VALID_INPUT, recipients: [email(partyId)] }, CTX,
      );

      expect(result).toEqual({ ok: true, transmittalId: expect.any(String) });
      expect(hasManufacturerQuery(db)).toBe(false);
    },
  );

  it.each(BAD_EMAILS)('P5: should reject EMAIL partyId %j without a query or batch', async (partyId) => {
    const { db, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [email(partyId)] }, CTX,
    );

    expect(result).toEqual({ ok: false, reason: 'INVALID_RECIPIENT' });
    expect(hasManufacturerQuery(db)).toBe(false);
    expect(db.batch).not.toHaveBeenCalled();
  });

  it('P5: should accept an EMAIL partyId of exactly EMAIL_PARTY_MAX_LENGTH chars and reject one more', async () => {
    expect(EMAIL_AT_CAP).toHaveLength(EMAIL_PARTY_MAX_LENGTH);
    expect(EMAIL_OVER_CAP).toHaveLength(EMAIL_PARTY_MAX_LENGTH + 1);
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [email(EMAIL_AT_CAP)] }, CTX,
    );

    expect(result).toEqual({ ok: true, transmittalId: expect.any(String) });
  });

  it('P6: should run gate, versions, manufacturers, numbering, then the batch', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    existingManufacturers(mockAll, [PORTAL_MANUFACTURER_ID]);
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    await createTransmittal(db as never, { ...VALID_INPUT, recipients: [portal('42')] }, CTX);

    const versions = prepareOrder(db, 'FROM doc_versions');
    const manufacturers = prepareOrder(db, 'FROM manufacturers');
    const numbering = prepareOrder(db, 'COUNT(*)');
    expect(mockOwns.mock.invocationCallOrder[0]).toBeLessThan(versions);
    expect(versions).toBeLessThan(manufacturers);
    expect(manufacturers).toBeLessThan(numbering);
    expect(numbering).toBeLessThan(db.batch.mock.invocationCallOrder[0]);
  });

  it('P7: should keep INVALID_RECIPIENT distinct from PROJECT_NOT_FOUND', async () => {
    const { db, mockAll } = createMockDb();
    ownVersions(mockAll, [VERSION_ID]);
    existingManufacturers(mockAll, []);

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [portal('42')] }, CTX,
    );

    expect(result).not.toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
  });

  it('P8: should return PROJECT_NOT_FOUND, not INVALID_RECIPIENT, when the project gate denies', async () => {
    const { db, mockAll } = createMockDb();
    mockOwns.mockResolvedValue(false);

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [portal('party-001')] }, CTX,
    );

    expect(result).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(mockAll).not.toHaveBeenCalled();
  });

  it('P9: should return PROJECT_NOT_FOUND, not INVALID_RECIPIENT, on a version shortfall', async () => {
    const { db, mockAll } = createMockDb();
    ownVersions(mockAll, []);

    const result = await createTransmittal(
      db as never, { ...VALID_INPUT, recipients: [portal('party-001')] }, CTX,
    );

    expect(result).toEqual({ ok: false, reason: 'PROJECT_NOT_FOUND' });
    expect(hasManufacturerQuery(db)).toBe(false);
  });

  it('P10: should reject the whole call when one of several recipients is invalid', async () => {
    const absent = createMockDb();
    ownVersions(absent.mockAll, [VERSION_ID]);
    existingManufacturers(absent.mockAll, []);
    const absentResult = await createTransmittal(
      absent.db as never, { ...VALID_INPUT, recipients: [email(EMAIL_PARTY_ID), portal('42')] }, CTX,
    );
    expect(absentResult).toEqual({ ok: false, reason: 'INVALID_RECIPIENT' });
    expect(absent.db.batch).not.toHaveBeenCalled();

    const malformed = createMockDb();
    ownVersions(malformed.mockAll, [VERSION_ID]);
    const malformedResult = await createTransmittal(
      malformed.db as never, { ...VALID_INPUT, recipients: [email(EMAIL_PARTY_ID), portal('007')] }, CTX,
    );
    expect(malformedResult).toEqual({ ok: false, reason: 'INVALID_RECIPIENT' });
    expect(hasManufacturerQuery(malformed.db)).toBe(false);
    expect(malformed.db.batch).not.toHaveBeenCalled();
  });
});

describe('validateRecipients (EBATT-506 §4.4)', () => {
  const portalIds = (n: number): string[] => Array.from({ length: n }, (_, i) => String(1000 + i));

  it('VR1: should query a duplicated PORTAL id once', async () => {
    const { db, mockAll, mockBind } = createMockDb();
    existingManufacturers(mockAll, [42]);

    const valid = await validateRecipients(db as never, [portal('42'), portal('42')]);

    expect(valid).toBe(true);
    expect(db.prepare).toHaveBeenCalledOnce();
    expect(mockBind.mock.calls[0]).toEqual([42]);
  });

  it('VR2: should split 60 distinct ids into 50 + 10 and decide on the union', async () => {
    const ids = portalIds(60);
    const { db, mockAll, mockBind } = createMockDb();
    existingManufacturers(mockAll, ids.slice(0, 50).map(Number));
    existingManufacturers(mockAll, ids.slice(50).map(Number));

    const valid = await validateRecipients(db as never, ids.map(portal));

    expect(valid).toBe(true);
    expect(db.prepare).toHaveBeenCalledTimes(2);
    expect(mockBind.mock.calls[0]).toHaveLength(50);
    expect(mockBind.mock.calls[1]).toEqual(ids.slice(50).map(Number));

    const short = createMockDb();
    existingManufacturers(short.mockAll, ids.slice(0, 50).map(Number));
    existingManufacturers(short.mockAll, ids.slice(50, 59).map(Number));
    expect(await validateRecipients(short.db as never, ids.map(portal))).toBe(false);
  });

  it('VR3: should use one statement at exactly the chunk size and two just above it', async () => {
    const atCap = createMockDb();
    existingManufacturers(atCap.mockAll, []);
    await validateRecipients(atCap.db as never, portalIds(RECIPIENT_EXISTENCE_CHUNK_SIZE).map(portal));
    expect(atCap.db.prepare).toHaveBeenCalledTimes(1);

    const overCap = createMockDb();
    existingManufacturers(overCap.mockAll, []);
    existingManufacturers(overCap.mockAll, []);
    await validateRecipients(overCap.db as never, portalIds(RECIPIENT_EXISTENCE_CHUNK_SIZE + 1).map(portal));
    expect(overCap.db.prepare).toHaveBeenCalledTimes(2);
  });

  it('VR4: should return true for EMAIL-only input without preparing a statement', async () => {
    const { db } = createMockDb();

    const valid = await validateRecipients(db as never, [email(EMAIL_PARTY_ID), email('b@example.org')]);

    expect(valid).toBe(true);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it('VR5: should fail closed when the result has no rows array', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({ success: true, meta: {} });

    expect(await validateRecipients(db as never, [portal('42')])).toBe(false);
  });

  it('VR6: should query manufacturers by id only, with no project, tenant or user predicate', async () => {
    const { db, mockAll } = createMockDb();
    existingManufacturers(mockAll, []);

    await validateRecipients(db as never, [portal('42')]);

    const sql = preparedSql(db)[0];
    expect(sql).toContain('FROM manufacturers');
    expect(sql).toContain('WHERE id IN (');
    expect(sql).not.toContain('project');
    expect(sql).not.toContain('tenant');
    expect(sql).not.toContain('user_id');
  });

  it('VR7: isRecipientShapeValid should decide the shape table without a DB', () => {
    expect(isRecipientShapeValid(portal('42'))).toBe(true);
    expect(isRecipientShapeValid(portal('007'))).toBe(false);
    expect(isRecipientShapeValid(email(EMAIL_PARTY_ID))).toBe(true);
    expect(isRecipientShapeValid(email('42'))).toBe(false);
  });
});

describe('isPartyToRfiProject (MT_BF_2)', () => {
  const RFI_PROJECT_ID = 'pw-638';
  const RFI_PARTY_ID = '6380001';

  it('H1: should return true when a transmittal recipient row exists on the project', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ok: 1 });

    const isParty = await isPartyToRfiProject(db as never, RFI_PROJECT_ID, RFI_PARTY_ID);

    expect(isParty).toBe(true);
    expect(db.prepare).toHaveBeenCalledOnce();
    const sql = preparedSql(db)[0];
    expect(sql).toMatch(/FROM transmittals/);
    expect(sql).toMatch(/transmittal_recipients/);
  });

  it('H2: should return false when no recipient row matches', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const isParty = await isPartyToRfiProject(db as never, RFI_PROJECT_ID, RFI_PARTY_ID);

    expect(isParty).toBe(false);
  });

  it('H3: should bind the project first and the party second', async () => {
    const { db, mockFirst, mockBind } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ok: 1 });

    await isPartyToRfiProject(db as never, RFI_PROJECT_ID, RFI_PARTY_ID);

    expect(mockBind).toHaveBeenCalledTimes(1);
    expect(mockBind).toHaveBeenCalledWith(RFI_PROJECT_ID, RFI_PARTY_ID);
  });

  it('H4: should issue one statement and no batch', async () => {
    const { db, mockFirst, mockAll } = createMockDb();
    mockFirst.mockResolvedValueOnce({ ok: 1 });

    await isPartyToRfiProject(db as never, RFI_PROJECT_ID, RFI_PARTY_ID);

    expect(db.prepare).toHaveBeenCalledOnce();
    expect(mockFirst).toHaveBeenCalledOnce();
    expect(mockAll).not.toHaveBeenCalled();
    expect(db.batch).not.toHaveBeenCalled();
  });
});

describe('assignTransmittalNo', () => {
  it('should assign T-001 for the first transmittal', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ cnt: 0 });

    const no = await assignTransmittalNo(db as never, PROJECT_ID);
    expect(no).toBe('T-001');
  });

  it('should assign T-002 for the second transmittal', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce({ cnt: 1 });

    const no = await assignTransmittalNo(db as never, PROJECT_ID);
    expect(no).toBe('T-002');
  });
});

describe('listTransmittals', () => {
  it('should return all transmittals for a project sorted by issued_at desc', async () => {
    const { db, mockAll } = createMockDb();
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: 'tx-002', project_id: PROJECT_ID, transmittal_no: 'T-002',
          subject: 'Second', purpose_code: 'IFA', issued_at: 1700000200,
          issued_by: USER_ID, cover_message_id: null, due_ack_at: null,
        },
        {
          id: 'tx-001', project_id: PROJECT_ID, transmittal_no: 'T-001',
          subject: 'First', purpose_code: 'IFI', issued_at: 1700000100,
          issued_by: USER_ID, cover_message_id: null, due_ack_at: null,
        },
      ],
    });

    const list = await listTransmittals(db as never, PROJECT_ID);

    expect(list).toHaveLength(2);
    expect(list[0].transmittalNo).toBe('T-002');
    expect(list[1].transmittalNo).toBe('T-001');
    expect(list[0].purposeCode).toBe('IFA');
    expect(list[1].purposeCode).toBe('IFI');
  });
});

describe('getTransmittal', () => {
  it('should return transmittal with items and recipients populated', async () => {
    const { db, mockFirst, mockAll } = createMockDb();

    // First call: get transmittal row
    mockFirst.mockResolvedValueOnce({
      id: 'tx-001', project_id: PROJECT_ID, transmittal_no: 'T-001',
      subject: 'Design Package', purpose_code: 'IFR', issued_at: 1700000100,
      issued_by: USER_ID, cover_message_id: null, due_ack_at: 1700100000,
    });

    // Second call: get items
    mockAll.mockResolvedValueOnce({
      results: [
        { id: 'item-001', transmittal_id: 'tx-001', version_id: VERSION_ID, required_action: 'REVIEW' },
      ],
    });

    // Third call: get recipients with acks
    mockAll.mockResolvedValueOnce({
      results: [
        {
          id: RECIPIENT_ID, transmittal_id: 'tx-001', party_id: PARTY_ID,
          delivery_method: 'PORTAL', delivered_at: null,
          ack_status: 'PENDING', acked_at: null,
        },
      ],
    });

    const result = await getTransmittal(db as never, 'tx-001');

    expect(result).not.toBeNull();
    expect(result!.transmittalNo).toBe('T-001');
    expect(result!.items).toHaveLength(1);
    expect(result!.items[0].requiredAction).toBe('REVIEW');
    expect(result!.recipients).toHaveLength(1);
    expect(result!.recipients[0].ackStatus).toBe('PENDING');
    expect(result!.dueAckAt).toBe(1700100000);
  });

  it('should return null for non-existent transmittal', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await getTransmittal(db as never, 'nonexistent');
    expect(result).toBeNull();
  });
});

describe('ackTransmittal', () => {
  it('should update ack_status to ACKED with timestamp', async () => {
    const { db, mockFirst, mockRun } = createMockDb();

    // Recipient lookup
    mockFirst.mockResolvedValueOnce({ party_id: PARTY_ID });
    mockRun.mockResolvedValueOnce({ success: true, meta: { changes: 1, duration: 0, size_after: 0, rows_read: 1, rows_written: 1, last_row_id: 0 } });

    const result = await ackTransmittal(db as never, {
      recipientId: RECIPIENT_ID,
      partyId: PARTY_ID,
      ackStatus: 'ACKED',
    });

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();

    // Verify UPDATE was called
    const prepareArgs = db.prepare.mock.calls.map((c: string[]) => c[0]);
    const updateCall = prepareArgs.find((q: string) => q.includes('UPDATE transmittal_acks'));
    expect(updateCall).toBeDefined();
  });

  it('should reject ack for wrong party_id', async () => {
    const { db, mockFirst } = createMockDb();

    // Recipient belongs to a different party
    mockFirst.mockResolvedValueOnce({ party_id: 'other-party' });

    const result = await ackTransmittal(db as never, {
      recipientId: RECIPIENT_ID,
      partyId: PARTY_ID,
      ackStatus: 'ACKED',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe('Party ID does not match recipient');
  });

  it('should return error for non-existent recipient', async () => {
    const { db, mockFirst } = createMockDb();
    mockFirst.mockResolvedValueOnce(null);

    const result = await ackTransmittal(db as never, {
      recipientId: 'nonexistent',
      partyId: PARTY_ID,
      ackStatus: 'ACKED',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe('Recipient not found');
  });
});

describe('Zod validation', () => {
  it('should reject invalid purpose_code', () => {
    const result = createTransmittalSchema.safeParse({
      ...VALID_INPUT,
      purposeCode: 'INVALID',
    });
    expect(result.success).toBe(false);
  });

  it('should reject empty items array', () => {
    const result = createTransmittalSchema.safeParse({
      ...VALID_INPUT,
      items: [],
    });
    expect(result.success).toBe(false);
  });

  it('should reject ack with status PENDING', () => {
    const result = ackTransmittalSchema.safeParse({
      recipientId: RECIPIENT_ID,
      partyId: PARTY_ID,
      ackStatus: 'PENDING',
    });
    expect(result.success).toBe(false);
  });

  it('should accept valid createTransmittal input', () => {
    const result = createTransmittalSchema.safeParse(VALID_INPUT);
    expect(result.success).toBe(true);
  });
});
