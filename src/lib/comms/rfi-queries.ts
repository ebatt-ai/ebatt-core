/**
 * D1 CRUD functions for RFI tables (EBATT-029B Sprint 2).
 * Raw SQL with parameter binding — no ORM.
 * RFI state machine: OPEN → ANSWERED → CLOSED, OPEN → VOID.
 * CLOSED and VOID are terminal states.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  RfiRow,
  RfiLinkRow,
  RfiResponseRow,
  Rfi,
  RfiLink,
  RfiResponse,
  RfiStatus,
  RfiLinkType,
  RfiResponseStatus,
} from './types';
import type { ProjectAuthContext } from './transmittal-queries'; // P07: transmittal-queries.ts:29
import { RFI_OWNER_JOIN, RFI_OWNER_PREDICATE, verifyCommsProjectOwnership } from './project-gate';
import { allVersionsCallerOwned } from './transmittal-authz'; // P07: transmittal-authz.ts:76

// Re-exported: rfi-ownership.test.ts and P09 import the owner fragments from this module.
export { RFI_OWNER_JOIN, RFI_OWNER_PREDICATE } from './project-gate';

/** Valid state transitions for the RFI state machine. */
const VALID_RFI_TRANSITIONS: Record<RfiStatus, RfiStatus[]> = {
  OPEN: ['ANSWERED', 'VOID'],
  ANSWERED: ['CLOSED', 'OPEN'],
  CLOSED: [],
  VOID: [],
};

/** Terminal states that set closed_at timestamp. */
const TERMINAL_STATES: ReadonlySet<RfiStatus> = new Set(['CLOSED', 'VOID']);

// --- Row mapping ---

function mapRfiRow(row: RfiRow): Omit<Rfi, 'links' | 'responses'> {
  return {
    id: row.id,
    projectId: row.project_id,
    rfiNo: row.rfi_no,
    threadId: row.thread_id,
    title: row.title,
    status: row.status as RfiStatus,
    raisedByPartyId: row.raised_by_party_id,
    raisedAt: row.raised_at,
    dueAt: row.due_at,
    closedAt: row.closed_at,
  };
}

function mapLinkRow(row: RfiLinkRow): RfiLink {
  return {
    id: row.id,
    versionId: row.version_id,
    linkType: row.link_type as RfiLinkType,
  };
}

function mapResponseRow(row: RfiResponseRow): RfiResponse {
  return {
    id: row.id,
    messageId: row.message_id,
    respondedAt: row.responded_at,
    respondedByPartyId: row.responded_by_party_id,
    responseStatus: row.response_status as RfiResponseStatus,
  };
}

// --- Sequential RFI number ---

/**
 * Assign next sequential RFI number for a project.
 * COUNT+1 approach — UNIQUE(project_id, rfi_no) catches concurrent duplicates.
 */
export async function assignRfiNo(
  db: D1Database,
  projectId: string
): Promise<string> {
  const result = await db
    .prepare('SELECT COUNT(*) as cnt FROM rfis WHERE project_id = ?')
    .bind(projectId)
    .first<{ cnt: number }>();
  const next = (result?.cnt ?? 0) + 1;
  return `RFI-${String(next).padStart(3, '0')}`;
}

// --- Create RFI (batch: thread + RFI + links) ---

interface CreateRfiInput {
  projectId: string;
  title: string;
  raisedByPartyId: string;
  createdBy: string;
  dueAt?: number;
  links?: Array<{ versionId: string; linkType: RfiLinkType }>;
  initialMessage?: string;
}

/**
 * Outcome of createRfiForUser (EBATT-514). PROJECT_NOT_FOUND deliberately
 * collapses "does not exist", "not owned" and "a link's versionId does not
 * resolve to a project the caller owns": a distinguishable reason re-opens the
 * EBATT-499 AC#2 enumeration oracle (same rule as CreateTransmittalResult).
 */
export type CreateRfiResult =
  | { ok: true; rfiId: string }
  | { ok: false; reason: 'PROJECT_NOT_FOUND' };

/**
 * Insert an RFI with its backing thread, document links and optional initial
 * message in a single batch. Returns the RFI id.
 *
 * Module-private (EBATT-514 Sprint 4): reached only through createRfiForUser,
 * after the comms project gate (project-gate.ts) and link-version resolution. Do not
 * export it — an exported copy would re-open an ungated write path.
 */
async function insertRfi(
  db: D1Database,
  input: CreateRfiInput
): Promise<string> {
  const rfiId = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  const rfiNo = await assignRfiNo(db, input.projectId);

  const stmts: Array<ReturnType<D1Database['prepare']>> = [
    // Create backing thread (type='RFI')
    db.prepare(
      `INSERT INTO threads (id, project_id, thread_type, subject, created_by)
       VALUES (?, ?, 'RFI', ?, ?)`
    ).bind(threadId, input.projectId, input.title, input.createdBy),

    // Create RFI record
    db.prepare(
      `INSERT INTO rfis (id, project_id, rfi_no, thread_id, title, raised_by_party_id, due_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      rfiId, input.projectId, rfiNo, threadId,
      input.title, input.raisedByPartyId, input.dueAt ?? null
    ),
  ];

  // Add document links
  for (const link of input.links ?? []) {
    const linkId = crypto.randomUUID();
    stmts.push(
      db.prepare(
        `INSERT INTO rfi_links (id, rfi_id, version_id, link_type)
         VALUES (?, ?, ?, ?)`
      ).bind(linkId, rfiId, link.versionId, link.linkType)
    );
  }

  // Add initial question as first message on the thread
  if (input.initialMessage) {
    const messageId = crypto.randomUUID();
    stmts.push(
      db.prepare(
        `INSERT INTO messages (id, thread_id, project_id, direction, channel, from_party_id, body, created_by)
         VALUES (?, ?, ?, 'OUTBOUND', 'PORTAL', ?, ?, ?)`
      ).bind(
        messageId, threadId, input.projectId,
        input.raisedByPartyId, input.initialMessage, input.createdBy
      )
    );
  }

  await db.batch(stmts);
  return rfiId;
}

/**
 * Ownership-gated RFI creation (EBATT-514). Both checks run before an RFI number
 * is assigned or anything is written:
 *   1. ctx.userId owns input.projectId under ctx.tenantId, per the comms project
 *      gate (project-gate.ts).
 *   2. Every distinct links[].versionId resolves to a project_contexts project the
 *      caller owns (allVersionsCallerOwned). Caller-ownership, NOT
 *      project-consistency: that cross-check is unsatisfiable at HEAD (ADR-0010
 *      Decision 3). No links is vacuous: no rfi_links row is written.
 * raisedByPartyId is not resolved here: party ids have no registry (0021:11,
 * ADR-0010 Decision 4; EBATT-514 §2.5).
 */
export async function createRfiForUser(
  db: D1Database,
  input: CreateRfiInput,
  ctx: ProjectAuthContext
): Promise<CreateRfiResult> {
  // The comms project gate (project-gate.ts) decides the namespace rfis.project_id stores.
  const owns = await verifyCommsProjectOwnership(db, ctx, input.projectId);
  if (!owns) return { ok: false, reason: 'PROJECT_NOT_FOUND' };

  const linksOwned = await allVersionsCallerOwned(
    db,
    ctx,
    (input.links ?? []).map((link) => link.versionId),
  );
  if (!linksOwned) return { ok: false, reason: 'PROJECT_NOT_FOUND' };

  return { ok: true, rfiId: await insertRfi(db, input) };
}

// --- Transition RFI status (state machine, ownership-scoped; EBATT-523) ---

/**
 * Input to transitionRfiStatusForUser (EBATT-523). projectId is REQUIRED but
 * nullable so every caller states which surface it is: a project the caller
 * named (bound as r.project_id = ?), or null when the surface names only the
 * RFI (POST /api/v1/rfis/[id]/transition). Ownership is asserted either way.
 */
export interface TransitionRfiInput {
  rfiId: string;
  newStatus: RfiStatus;
  projectId: string | null;
}

/**
 * Outcome of transitionRfiStatusForUser (EBATT-523). RFI_NOT_FOUND collapses
 * "no such RFI", "not in the named project" and "in a project the caller does
 * not own": a distinguishable reason re-opens the EBATT-499 AC#2 enumeration
 * oracle (same rule as CreateRfiResult). INVALID_TRANSITION is reachable only
 * after the RFI resolves to an owned project, so its status text discloses
 * nothing to a non-owner.
 */
export type TransitionRfiResult =
  | { ok: true }
  | { ok: false; reason: 'RFI_NOT_FOUND' }
  | { ok: false; reason: 'INVALID_TRANSITION'; error: string };

/**
 * Ownership-scoped RFI transition (EBATT-523). The RFI is resolved through the
 * comms owner fragments (RFI_OWNER_JOIN / RFI_OWNER_PREDICATE, project-gate.ts;
 * ADR-0010 Decision 1) BEFORE the state machine runs, and the UPDATE is keyed
 * on the resolved (id, project_id) pair, never on id alone. Terminal states
 * (CLOSED, VOID) set closed_at; others clear it. Both UPDATE texts are
 * literals; nothing caller-supplied is interpolated.
 */
export async function transitionRfiStatusForUser(
  db: D1Database,
  input: TransitionRfiInput,
  ctx: ProjectAuthContext
): Promise<TransitionRfiResult> {
  const projectFilter = input.projectId === null ? '' : ' AND r.project_id = ?';
  const projectBind = input.projectId === null ? [] : [input.projectId];

  const row = await db
    .prepare(
      'SELECT r.status, r.project_id FROM rfis r' + RFI_OWNER_JOIN +
        ' WHERE r.id = ?' + projectFilter + RFI_OWNER_PREDICATE
    )
    .bind(input.rfiId, ...projectBind, ctx.userId, ctx.tenantId)
    .first<{ status: string; project_id: string }>();

  if (!row) return { ok: false, reason: 'RFI_NOT_FOUND' };

  const currentStatus = row.status as RfiStatus;
  if (!VALID_RFI_TRANSITIONS[currentStatus].includes(input.newStatus)) {
    return {
      ok: false,
      reason: 'INVALID_TRANSITION',
      error: `Cannot transition from ${currentStatus} to ${input.newStatus}`,
    };
  }

  const sql = TERMINAL_STATES.has(input.newStatus)
    ? 'UPDATE rfis SET status = ?, closed_at = unixepoch() WHERE id = ? AND project_id = ?'
    : 'UPDATE rfis SET status = ?, closed_at = NULL WHERE id = ? AND project_id = ?';
  await db.prepare(sql).bind(input.newStatus, input.rfiId, row.project_id).run();

  return { ok: true };
}

// --- Respond to RFI ---

interface RespondToRfiInput {
  rfiId: string;
  messageId: string;
  respondedByPartyId: string;
  responseStatus?: RfiResponseStatus;
}

/**
 * Add a response to an RFI. Auto-transitions status to ANSWERED if currently OPEN.
 * Uses db.batch() for atomicity (insert response + update status).
 */
export async function respondToRfi(
  db: D1Database,
  input: RespondToRfiInput
): Promise<{ success: boolean; responseId: string; error?: string }> {
  const responseId = crypto.randomUUID();
  const responseStatus = input.responseStatus ?? 'OFFICIAL';

  // Check current RFI status
  const row = await db
    .prepare('SELECT status FROM rfis WHERE id = ?')
    .bind(input.rfiId)
    .first<{ status: string }>();

  if (!row) {
    return { success: false, responseId: '', error: 'RFI not found' };
  }

  const currentStatus = row.status as RfiStatus;

  // Reject responses to terminal-state RFIs
  if (TERMINAL_STATES.has(currentStatus)) {
    return { success: false, responseId: '', error: `Cannot respond to ${currentStatus} RFI` };
  }

  // Build batch: always insert response, conditionally update status
  const stmts: Array<ReturnType<D1Database['prepare']>> = [
    db.prepare(
      `INSERT INTO rfi_responses (id, rfi_id, message_id, responded_by_party_id, response_status)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(responseId, input.rfiId, input.messageId, input.respondedByPartyId, responseStatus),
  ];

  // Auto-transition OPEN → ANSWERED
  if (currentStatus === 'OPEN') {
    stmts.push(
      db.prepare(
        `UPDATE rfis SET status = 'ANSWERED' WHERE id = ?`
      ).bind(input.rfiId)
    );
  }

  await db.batch(stmts);
  return { success: true, responseId };
}

// --- List RFIs ---

/**
 * Ownership-scoped RFI list (EBATT-514). Returns the RFIs of a project the caller
 * owns and an EMPTY ARRAY for one they do not own or that does not exist. The
 * predicate is in the SQL, so a caller that forgets its gate discloses nothing.
 * Sorted by raised_at desc; the status filter is bound, never interpolated.
 */
export async function listRfisForUser(
  db: D1Database,
  projectId: string,
  ctx: ProjectAuthContext,
  statusFilter?: RfiStatus
): Promise<Array<Omit<Rfi, 'links' | 'responses'>>> {
  const base =
    'SELECT r.* FROM rfis r' + RFI_OWNER_JOIN + ' WHERE r.project_id = ?' + RFI_OWNER_PREDICATE;

  const statement = statusFilter
    ? db
        .prepare(`${base} AND r.status = ? ORDER BY r.raised_at DESC`)
        .bind(projectId, ctx.userId, ctx.tenantId, statusFilter)
    : db
        .prepare(`${base} ORDER BY r.raised_at DESC`)
        .bind(projectId, ctx.userId, ctx.tenantId);

  const { results } = await statement.all<RfiRow>();
  return (results ?? []).map(mapRfiRow);
}

// --- Get single RFI with links + responses ---

/**
 * Get an RFI by ID with links and responses populated.
 * Uses 3 sequential queries (same pattern as getTransmittal in Sprint 1).
 */
export async function getRfi(
  db: D1Database,
  rfiId: string
): Promise<Rfi | null> {
  const row = await db
    .prepare('SELECT * FROM rfis WHERE id = ?')
    .bind(rfiId)
    .first<RfiRow>();

  if (!row) return null;

  const { results: linkRows } = await db
    .prepare('SELECT * FROM rfi_links WHERE rfi_id = ?')
    .bind(rfiId)
    .all<RfiLinkRow>();

  const { results: responseRows } = await db
    .prepare('SELECT * FROM rfi_responses WHERE rfi_id = ? ORDER BY responded_at ASC')
    .bind(rfiId)
    .all<RfiResponseRow>();

  return {
    ...mapRfiRow(row),
    links: (linkRows ?? []).map(mapLinkRow),
    responses: (responseRows ?? []).map(mapResponseRow),
  };
}

// --- List RFIs for a party (manufacturer-scoped) ---

/**
 * List RFIs on projects where the given party is a transmittal recipient.
 * This links manufacturers to RFIs through the transmittal system —
 * if a manufacturer has received a transmittal on a project, they can
 * see RFIs on that project. Optional status filter.
 * Sorted by raised_at desc.
 */
export async function listRfisForParty(
  db: D1Database,
  partyId: string,
  statusFilter?: RfiStatus
): Promise<Array<Omit<Rfi, 'links' | 'responses'>>> {
  const baseQuery = `
    SELECT DISTINCT r.*
    FROM rfis r
    WHERE r.project_id IN (
      SELECT DISTINCT t.project_id
      FROM transmittals t
      JOIN transmittal_recipients tr ON tr.transmittal_id = t.id
      WHERE tr.party_id = ?
    )`;

  if (statusFilter) {
    const { results } = await db
      .prepare(`${baseQuery} AND r.status = ? ORDER BY r.raised_at DESC`)
      .bind(partyId, statusFilter)
      .all<RfiRow>();
    return (results ?? []).map(mapRfiRow);
  }

  const { results } = await db
    .prepare(`${baseQuery} ORDER BY r.raised_at DESC`)
    .bind(partyId)
    .all<RfiRow>();
  return (results ?? []).map(mapRfiRow);
}

export { VALID_RFI_TRANSITIONS };
