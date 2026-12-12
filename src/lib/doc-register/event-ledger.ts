/**
 * Event ledger functions for tamper-evident audit trail (EBATT-029A Sprint 3).
 * Extracted from queries.ts: computeEventHash, getLatestEventHash.
 * New: appendEvent, verifyEventChainForUser.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { EventType, RevisionEventRow } from './types';

/**
 * SHA-256 hash for event chain (tamper-evident audit trail).
 * Concatenates prevHash (or empty string) with payload, produces hex digest.
 */
export async function computeEventHash(
  prevHash: string | null,
  payload: string,
): Promise<string> {
  const data = (prevHash ?? '') + payload;
  const buf = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(data),
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Gets the most recent event hash for a project (for chain linking).
 */
export async function getLatestEventHash(
  db: D1Database,
  projectId: string,
): Promise<string | null> {
  const result = await db
    .prepare(
      'SELECT event_hash FROM revision_events WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
    )
    .bind(projectId)
    .first<{ event_hash: string }>();

  return result?.event_hash ?? null;
}

/** Parameters for appending an event to the ledger. */
export interface AppendEventParams {
  projectId: string;
  docId: string;
  versionId?: string;
  eventType: EventType;
  payload: string;
  actorId: string;
}

/**
 * Append an event to the revision_events ledger with hash chain linkage.
 * Returns the computed event hash.
 */
export async function appendEvent(
  db: D1Database,
  params: AppendEventParams,
): Promise<string> {
  const prevHash = await getLatestEventHash(db, params.projectId);
  const eventHash = await computeEventHash(prevHash, params.payload);
  const eventId = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO revision_events (id, project_id, doc_id, version_id, event_type, payload, actor_id, event_hash, prev_event_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      eventId,
      params.projectId,
      params.docId,
      params.versionId ?? null,
      params.eventType,
      params.payload,
      params.actorId,
      eventHash,
      prevHash,
    )
    .run();

  return eventHash;
}

/** Result of event chain verification. */
export interface ChainVerificationResult {
  valid: boolean;
  eventsChecked: number;
  brokenAt?: string;
}

/**
 * Dual-namespace ownership join for `revision_events` (EBATT-513, plan item P05).
 *
 * Same shape and reasoning as DOC_REGISTER_OWNER_JOIN (doc-register/queries.ts):
 * LEFT JOIN both project namespaces, COALESCE to ONE owner, then require that
 * owner to equal the caller. Duplicated, not imported: queries.ts imports this
 * module (queries.ts:36), so importing back would be circular.
 *
 * NAMESPACE. revision_events.project_id REFERENCES project_contexts(id)
 * (migrations/0030…:158), so the workflow arm is expected to be unreachable for
 * this table, as for doc_register. Kept because the ruling is the ruling; leg
 * RA-513g measures the claim.
 *
 * NO re.tenant_id FILTER, deliberately. The chain is per project and hash-linked
 * across every writer; appendEvent (below) omits tenant_id and so takes the
 * 'ebatt' DEFAULT (migrations/0029…:27). Filtering on it could drop a link and
 * report a valid chain as broken. The tenant is pinned through pc.tenant_id /
 * pwu.tenant_id instead.
 */
export const REVISION_EVENTS_OWNER_JOIN =
  ' LEFT JOIN project_contexts  pc  ON pc.id  = re.project_id AND pc.tenant_id = ?' +
  ' LEFT JOIN project_workflows pw  ON pw.id  = re.project_id' +
  ' LEFT JOIN users             pwu ON pwu.id = pw.user_id    AND pwu.tenant_id = ?';

/** Fail-closed: COALESCE yields NULL when neither arm resolves, and NULL never
 *  equals a session user id. Appended LAST and unconditionally. */
export const REVISION_EVENTS_OWNER_PREDICATE =
  ' AND COALESCE(pc.user_id, pwu.id) = ?';

/** Recompute every hash and check every link of an ordered event list. */
async function walkEventChain(
  events: RevisionEventRow[],
): Promise<ChainVerificationResult> {
  if (events.length === 0) {
    return { valid: true, eventsChecked: 0 };
  }

  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const expectedPrev = i === 0 ? null : events[i - 1].event_hash;

    // Check prev_event_hash link
    if (event.prev_event_hash !== expectedPrev) {
      return {
        valid: false,
        eventsChecked: i + 1,
        brokenAt: event.id,
      };
    }

    // Recompute hash and verify
    const recomputed = await computeEventHash(expectedPrev, event.payload);
    if (recomputed !== event.event_hash) {
      return {
        valid: false,
        eventsChecked: i + 1,
        brokenAt: event.id,
      };
    }
  }

  return { valid: true, eventsChecked: events.length };
}

/**
 * Ownership-scoped chain verification (EBATT-513). Reads the project's ledger
 * only if the caller owns the project. For a project they do not own it reads
 * ZERO events and returns { valid: true, eventsChecked: 0 } — the same value as
 * an owned project with no events, so the result is no ownership oracle. Callers
 * that must tell the two apart gate first (the AI tool and closeout both do).
 *
 * `SELECT re.*` keeps the row shape exactly RevisionEventRow. BIND order is
 * (tenantId, tenantId, projectId, userId): the two JOIN placeholders precede the
 * WHERE. A transposition still type-checks.
 */
export async function verifyEventChainForUser(
  db: D1Database,
  tenantId: string,
  projectId: string,
  userId: string,
): Promise<ChainVerificationResult> {
  const { results } = await db
    .prepare(
      'SELECT re.* FROM revision_events re' +
        REVISION_EVENTS_OWNER_JOIN +
        ' WHERE re.project_id = ?' +
        REVISION_EVENTS_OWNER_PREDICATE +
        ' ORDER BY re.created_at ASC',
    )
    // Placeholders in statement order: pc.tenant_id, pwu.tenant_id,
    // re.project_id, COALESCE owner.
    .bind(tenantId, tenantId, projectId, userId)
    .all<RevisionEventRow>();

  return walkEventChain(results ?? []);
}
