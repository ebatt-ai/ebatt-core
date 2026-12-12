/**
 * Authorization helpers for the transmittal write path (EBATT-506).
 * Sprint 3: version caller-ownership. Sprint 4: recipient shape + existence
 * (weaker than AC#4). allVersionsCallerOwned is also consumed by createRfiForUser
 * for rfi_links versions (EBATT-514).
 *
 * Kept beside transmittal-queries.ts rather than inside it only because that
 * file is already over the 300-line quality gate; createTransmittal calls in.
 *
 * MT_BF_2 (EBATT-638): isPartyToRfiProject — the manufacturer RFI respond gate.
 */
import { z } from 'zod';
import type { D1Database } from '@/lib/cloudflare-types';
import type { ProjectAuthContext } from './transmittal-queries';
import type { CreateTransmittalInput } from './schemas';

/** D1 caps bound parameters per statement; 50 ids + 3 fixed binds stays well under it (spec §4.3). */
export const VERSION_RESOLUTION_CHUNK_SIZE = 50;

/**
 * Returns the subset of versionIds that resolve, through doc_versions ->
 * doc_register, to a project_contexts project owned by the caller.
 *
 * NOT a project-consistency check: doc_register.project_id is a
 * project_contexts id (0030:78), while the transmittal's project is in the
 * comms namespace that src/lib/comms/project-gate.ts decides. The
 * version-project consistency check stays descoped — see ADR-0010 Decision 3
 * and plan item P14. What this DOES assert: the caller owns the
 * version's project. So it blocks attaching another user's version; it does
 * not block attaching your own version from a different project of yours.
 *
 * NAMESPACE: project_contexts, deliberately — it may differ from the namespace
 * the comms gate asserts (project-gate.ts); doc_register's own FK (0068:51) puts
 * version ownership there. Do not "align" it with the gate, and never add a
 * bridge or fallback here (spec §2.5).
 *
 * Duplicates are resolved once. Empty input issues no query. Ids are queried
 * in sequential chunks of VERSION_RESOLUTION_CHUNK_SIZE.
 */
export async function resolveCallerOwnedVersions(
  db: D1Database,
  ctx: ProjectAuthContext,
  versionIds: readonly string[],
): Promise<Set<string>> {
  const distinct = [...new Set(versionIds)];
  const owned = new Set<string>();

  for (let start = 0; start < distinct.length; start += VERSION_RESOLUTION_CHUNK_SIZE) {
    const chunk = distinct.slice(start, start + VERSION_RESOLUTION_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(
        `SELECT DISTINCT dv.id AS id
           FROM doc_versions dv
           JOIN doc_register dr ON dr.id = dv.doc_id
           JOIN project_contexts pc ON pc.id = dr.project_id
          WHERE dr.tenant_id = ?
            AND pc.tenant_id = ?
            AND pc.user_id = ?
            AND dv.id IN (${placeholders})`
      )
      .bind(ctx.tenantId, ctx.tenantId, ctx.userId, ...chunk)
      .all<{ id: string }>();

    for (const row of results ?? []) owned.add(row.id);
  }

  return owned;
}

/**
 * True iff every distinct versionId resolves to a project_contexts project
 * owned by the caller (see resolveCallerOwnedVersions). A single shortfall
 * makes the whole call fail — no partial admit.
 *
 * Empty input returns true (vacuous). Transmittal lanes cannot pass it:
 * createTransmittalSchema requires items.min(1). An RFI with no links
 * legitimately does (createRfiForUser); true is correct there because no
 * rfi_links row is written. This is not a fail-open path.
 */
export async function allVersionsCallerOwned(
  db: D1Database,
  ctx: ProjectAuthContext,
  versionIds: readonly string[],
): Promise<boolean> {
  const owned = await resolveCallerOwnedVersions(db, ctx, versionIds);
  return versionIds.every((id) => owned.has(id));
}

/** RFC 5321 caps a forward-path at 256 octets including the angle brackets, so 254 for the address. */
export const EMAIL_PARTY_MAX_LENGTH = 254;

/** Canonical decimal form of a positive integer: no sign, no leading zero, no exponent, no whitespace. */
const PORTAL_PARTY_ID_PATTERN = /^[1-9][0-9]*$/;

/** Same D1 bound-parameter reasoning as VERSION_RESOLUTION_CHUNK_SIZE (no fixed binds here). */
export const RECIPIENT_EXISTENCE_CHUNK_SIZE = 50;

const emailPartySchema = z.string().email().max(EMAIL_PARTY_MAX_LENGTH);

type TransmittalRecipientInput = CreateTransmittalInput['recipients'][number];

/**
 * Shape only, no I/O. Exported so the shape table is testable without a DB.
 *
 * EMAIL: a conservative address (zod .email()) of at most 254 chars, stored
 * exactly as validated — no trim, no lower-casing.
 * PORTAL: the canonical decimal string of a positive safe integer. Canonical
 * because the portal read path matches party_id = String(manufacturerId), so
 * "007" or "7.0" would plant a row no manufacturer can ever read.
 */
export function isRecipientShapeValid(recipient: TransmittalRecipientInput): boolean {
  if (recipient.deliveryMethod === 'EMAIL') {
    return emailPartySchema.safeParse(recipient.partyId).success;
  }
  return (
    PORTAL_PARTY_ID_PATTERN.test(recipient.partyId) &&
    Number.isSafeInteger(Number(recipient.partyId))
  );
}

/**
 * True iff every recipient is shape-valid AND every distinct PORTAL id exists
 * in manufacturers(id). Shape runs first over ALL recipients; any failure
 * returns false with NO query. All-EMAIL input issues no query. PORTAL ids are
 * bound as numbers in sequential chunks of RECIPIENT_EXISTENCE_CHUNK_SIZE, and
 * a result with no rows array fails closed.
 *
 * Shape + existence only. This is WEAKER than AC#4, which asked for resolution
 * against the project. No party registry exists. party_id is unconstrained
 * TEXT, and manufacturers has no project or owner column, so no
 * party-to-project predicate can be written. See ADR-0010 Decision 4 and spec
 * §2.4. There is deliberately no ctx parameter and no tenant predicate:
 * manufacturers is global reference data (0003:8-14).
 */
export async function validateRecipients(
  db: D1Database,
  recipients: readonly TransmittalRecipientInput[],
): Promise<boolean> {
  if (!recipients.every(isRecipientShapeValid)) return false;

  const distinct = [
    ...new Set(
      recipients.filter((r) => r.deliveryMethod === 'PORTAL').map((r) => Number(r.partyId)),
    ),
  ];
  const found = new Set<number>();

  for (let start = 0; start < distinct.length; start += RECIPIENT_EXISTENCE_CHUNK_SIZE) {
    const chunk = distinct.slice(start, start + RECIPIENT_EXISTENCE_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`SELECT id FROM manufacturers WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all<{ id: number }>();

    for (const row of results ?? []) found.add(row.id);
  }

  return distinct.every((id) => found.has(id));
}

/**
 * True iff `partyId` is a recipient of a transmittal on `projectId` — the same
 * party-to-project rule `listRfisForParty` (rfi-queries.ts) applies to the
 * manufacturer RFI list. Mirrors that rule; the list keeps its own SQL
 * (rfi-queries.ts:425-453), so a change to either must be made in both
 * (MT_BF_2 / BF-2).
 *
 * PORTAL and EMAIL recipients both count, exactly as in the list: party_id is
 * the only key, and for a PORTAL recipient it is the canonical decimal string
 * of manufacturers.id (see isRecipientShapeValid above).
 *
 * This is a lookup of existing recipient rows, not a party registry; it does
 * not change validateRecipients' scope (ADR-0010 Decision 4).
 *
 * No tenant predicate: transmittals (0020:41-55) carry no tenant column, and
 * neither does the comms project table today (see project-gate.ts);
 * manufacturers is global reference data (0003:8-14). The project id IS the
 * scope — a party to another project is denied.
 */
export async function isPartyToRfiProject(
  db: D1Database,
  projectId: string,
  partyId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok
         FROM transmittals t
         JOIN transmittal_recipients tr ON tr.transmittal_id = t.id
        WHERE t.project_id = ?
          AND tr.party_id = ?
        LIMIT 1`,
    )
    .bind(projectId, partyId)
    .first<{ ok: number }>();
  return row !== null;
}
