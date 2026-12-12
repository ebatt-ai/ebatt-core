/**
 * Ownership-scoped project_knowledge reads in src/lib/design-package/package-queries.ts
 * (EBATT-503 Sprint 1): `getProjectKnowledgeForUser` (:441) and
 * `listProjectKnowledgeForUser` (:466). Both are exported and still uncalled when this
 * merges — Sprint 3 binds the AI tools to them, so nothing reaches this SQL at runtime yet.
 *
 * WHAT GREEN HERE PROVES: the exact SQL text handed to `prepare()`, and the order of the
 * values handed to `bind()`.
 *
 * HONEST LIMITATION, stated once and referenced below. D1 is stubbed completely:
 * `first()` and `all()` return whatever the test told them to. These cases therefore
 * cannot prove SQLite accepts the statement, that `COALESCE` resolves the owner, or that
 * the LEFT JOINs filter by tenant — a column typo in `pwu.id = pw.user_id` passes every
 * case in this file. That gap is closed only by SPEC §8.A (Sprint 3), which runs the
 * exported production SQL against a real local D1.
 *
 * The D1 stub is local by design. `createMockDb` is independently defined in 69 files
 * under src/; extracting a shared fixture would turn this into a repo-wide test refactor
 * owned by a later programme item (SPEC §5). Do not extract one here.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
// PROJECT_KNOWLEDGE_OWNER_JOIN / _PREDICATE are deliberately NOT imported: asserting
// sql.includes(THE_CONSTANT) would prove only that concatenation works, and would still
// pass if the constant itself were wrong (SPEC §5 / plan R3). Literal text is used below.
import {
  getProjectKnowledgeForUser,
  listProjectKnowledgeForUser,
} from '@/lib/design-package/package-queries';
import type { ProjectKnowledgeRow } from '@/lib/design-package/types';
import type { D1Database } from '@/lib/cloudflare-types';

const TENANT_ID = 'ebatt';
const PROJECT_ID = 'pc-1';
const USER_ID = 'u-1';
const KEY = 'sizing.capacity';

const ROW: ProjectKnowledgeRow = {
  id: 'pk-1',
  project_id: PROJECT_ID,
  key: KEY,
  scope: 'global',
  value_text: '1200',
  value_num: 1200,
  unit: 'Ah',
  source: 'calculation',
  source_doc_id: null,
  rev_number: 1,
  captured_at: 1_700_000_000,
};

/**
 * Minimal D1 stub: records prepare() SQL and bind() args, replays first()/all().
 * Diverges from the EBATT-499 idiom (doc-register/ownership-primitives.test.ts:37-54)
 * in exposing `mockAll` as well as `mockFirst` — this file exercises a list read too.
 */
function createMockDb() {
  const mockFirst = vi.fn();
  const mockAll = vi.fn();
  const mockBind = vi.fn();
  const statement = { bind: mockBind, first: mockFirst, all: mockAll, run: vi.fn() };
  mockBind.mockReturnValue(statement);
  const mockPrepare = vi.fn().mockReturnValue(statement);
  return {
    db: {
      prepare: mockPrepare,
      dump: vi.fn(),
      batch: vi.fn(),
      exec: vi.fn(),
    } as unknown as D1Database,
    mockPrepare,
    mockBind,
    mockFirst,
    mockAll,
  };
}

/** Every SQL string handed to prepare() during the test. */
function preparedSql(mock: ReturnType<typeof createMockDb>): string[] {
  return mock.mockPrepare.mock.calls
    .map((call) => call[0])
    .filter((sql): sql is string => typeof sql === 'string');
}

describe('getProjectKnowledgeForUser', () => {
  let mock: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mock = createMockDb();
  });

  it('T1: returns the row when first() resolves one', async () => {
    mock.mockFirst.mockResolvedValue(ROW);

    const row = await getProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID, KEY, 'global');

    expect(row).toEqual(ROW);
  });

  it('T2: returns null when first() resolves null', async () => {
    mock.mockFirst.mockResolvedValue(null);

    const row = await getProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID, KEY, 'global');

    // A non-owner and a non-existent key are indistinguishable by design (:428-430).
    expect(row).toBeNull();
  });

  it('T3: prepares the dual-namespace ownership join and binds tenant,tenant,project,key,scope,user', async () => {
    mock.mockFirst.mockResolvedValue(ROW);

    await getProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID, KEY, 'global');

    const sql = preparedSql(mock);
    expect(sql).toHaveLength(1);
    // Literal text, deliberately NOT derived from the imported constants: asserting
    // sql.includes(PROJECT_KNOWLEDGE_OWNER_JOIN) would prove only that string
    // concatenation works. The constants are alias-column-aligned with multiple
    // spaces, so these substrings stop short of the padding.
    expect(sql[0]).toContain('SELECT pk.* FROM project_knowledge pk');
    expect(sql[0]).toContain('LEFT JOIN project_contexts');
    expect(sql[0]).toContain('LEFT JOIN project_workflows');
    expect(sql[0]).toContain('LEFT JOIN users');
    expect(sql[0]).toContain('pc.tenant_id = ?');
    expect(sql[0]).toContain('pwu.tenant_id = ?');
    expect(sql[0]).toContain('COALESCE(pc.user_id, pwu.id) = ?');

    // The highest-value assertion in this sprint. The parameter order is
    // (db, tenantId, projectId, userId, key, scope) but the BIND order is
    // (tenantId, tenantId, projectId, key, scope, userId), because the JOIN
    // placeholders precede the WHERE placeholders. Transposing the two tenant binds
    // past projectId authorises across projects, still type-checks, and every other
    // case in this file still passes. This one does not.
    expect(mock.mockBind).toHaveBeenCalledTimes(1);
    expect(mock.mockBind).toHaveBeenCalledWith(TENANT_ID, TENANT_ID, PROJECT_ID, KEY, 'global', USER_ID);
  });

  it("T4: defaults the scope to 'global' in the fifth bind position", async () => {
    mock.mockFirst.mockResolvedValue(null);

    await getProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID, KEY);

    // Asserted as the full six-value call, not just the one value, so the default
    // cannot silently shift position.
    expect(mock.mockBind).toHaveBeenCalledWith(TENANT_ID, TENANT_ID, PROJECT_ID, KEY, 'global', USER_ID);
  });
});

describe('listProjectKnowledgeForUser', () => {
  let mock: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    mock = createMockDb();
  });

  it('T5: with no options binds exactly tenant,tenant,project,user and ends with the ownership predicate', async () => {
    mock.mockAll.mockResolvedValue({ results: [ROW] });

    const result = await listProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID);

    expect(result).toEqual([ROW]);
    expect(mock.mockBind).toHaveBeenCalledWith(TENANT_ID, TENANT_ID, PROJECT_ID, USER_ID);

    // Structural: the ownership predicate is the LAST AND before ORDER BY. Literal
    // regex, deliberately not built from PROJECT_KNOWLEDGE_OWNER_PREDICATE.
    const sql = preparedSql(mock);
    expect(sql[0]).toMatch(
      / AND COALESCE\(pc\.user_id, pwu\.id\) = \? ORDER BY pk\.captured_at DESC$/,
    );
  });

  it('T6: with scope and keyPrefix appends % and keeps the ownership predicate after both filters', async () => {
    mock.mockAll.mockResolvedValue({ results: [] });

    await listProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID, {
      scope: 'rack',
      keyPrefix: 'spatial.',
    });

    expect(mock.mockBind).toHaveBeenCalledWith(TENANT_ID, TENANT_ID, PROJECT_ID, 'rack', 'spatial.%', USER_ID);

    const sql = preparedSql(mock);
    expect(sql[0]).toMatch(
      / AND COALESCE\(pc\.user_id, pwu\.id\) = \? ORDER BY pk\.captured_at DESC$/,
    );
    // The userId bind stays last, AFTER the optional filters, because the predicate is
    // appended outside every branch (:488-491). An edit that moves it inside a branch
    // leaves some option combination unscoped; this is the case that catches it.
    expect(sql[0].indexOf('COALESCE')).toBeGreaterThan(sql[0].lastIndexOf('pk.key LIKE ?'));
  });

  it('T7: returns [] when all() resolves without a results array', async () => {
    mock.mockAll.mockResolvedValue({});

    const result = await listProjectKnowledgeForUser(mock.db, TENANT_ID, PROJECT_ID, USER_ID);

    // Exercises the `result.results || []` branch at :495.
    expect(result).toEqual([]);
  });
});
