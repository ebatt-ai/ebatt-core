/**
 * D1 CRUD functions for transmittal tables (EBATT-029B Sprint 1).
 * Raw SQL with parameter binding — no ORM.
 * Writes are ownership-gated where noted (createTransmittal, EBATT-506); reads
 * scope by projectId and rely on the caller's route gate.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  TransmittalRow,
  TransmittalItemRow,
  TransmittalRecipientRow,
  Transmittal,
  TransmittalItem,
  TransmittalRecipient,
  PurposeCode,
  RequiredAction,
  DeliveryMethod,
  AckStatus,
} from './types';
import type { CreateTransmittalInput } from './schemas';
import { verifyCommsProjectOwnership } from './project-gate';
import { allVersionsCallerOwned, validateRecipients } from './transmittal-authz';

/**
 * Caller identity for a project-scoped comms write. Never a wire field
 * (EBATT-506 §4.1) — it comes from the authenticated session or the AI tool
 * factory, not the request body. Exported for P08 reuse.
 */
export interface ProjectAuthContext {
  userId: string;
  tenantId: string;
}

/**
 * Outcome of createTransmittal (EBATT-506 §4.2).
 *
 * PROJECT_NOT_FOUND deliberately collapses "does not exist" and "not owned":
 * distinguishing them re-opens the EBATT-499 AC#2 enumeration oracle. It also
 * covers a versionId that does not exist or does not resolve to a project the
 * caller owns (EBATT-506 §4.3), for the same reason.
 * INVALID_RECIPIENT is returned when a partyId fails shape or existence
 * validation (EBATT-506 §4.4). It is deliberately NOT collapsed into
 * PROJECT_NOT_FOUND: a partyId names global reference data (manufacturers) or
 * an address, not another user's project, so reporting it discloses nothing
 * cross-tenant. It is only reachable after the project and version checks pass.
 */
export type CreateTransmittalResult =
  | { ok: true; transmittalId: string }
  | { ok: false; reason: 'PROJECT_NOT_FOUND' }
  | { ok: false; reason: 'INVALID_RECIPIENT' };

// --- Row mapping ---

function mapTransmittalRow(row: TransmittalRow): Omit<Transmittal, 'items' | 'recipients'> {
  return {
    id: row.id,
    projectId: row.project_id,
    transmittalNo: row.transmittal_no,
    subject: row.subject,
    purposeCode: row.purpose_code as PurposeCode,
    issuedAt: row.issued_at,
    issuedBy: row.issued_by,
    dueAckAt: row.due_ack_at,
  };
}

function mapItemRow(row: TransmittalItemRow): TransmittalItem {
  return {
    id: row.id,
    versionId: row.version_id,
    requiredAction: row.required_action as RequiredAction,
  };
}

interface RecipientWithAck extends TransmittalRecipientRow {
  ack_status: string;
  acked_at: number | null;
}

function mapRecipientRow(row: RecipientWithAck): TransmittalRecipient {
  return {
    id: row.id,
    partyId: row.party_id,
    deliveryMethod: row.delivery_method as DeliveryMethod,
    deliveredAt: row.delivered_at,
    ackStatus: (row.ack_status ?? 'PENDING') as AckStatus,
    ackedAt: row.acked_at ?? null,
  };
}

// --- Sequential transmittal number ---

/**
 * Assign next sequential transmittal number for a project.
 * Uses COUNT+1 approach — same pattern as EBATT-029A getNextDocNumber.
 * UNIQUE(project_id, transmittal_no) constraint catches concurrent duplicates.
 */
export async function assignTransmittalNo(
  db: D1Database,
  projectId: string
): Promise<string> {
  const result = await db
    .prepare('SELECT COUNT(*) as cnt FROM transmittals WHERE project_id = ?')
    .bind(projectId)
    .first<{ cnt: number }>();
  const next = (result?.cnt ?? 0) + 1;
  return `T-${String(next).padStart(3, '0')}`;
}

// --- Create transmittal (batch) ---

/**
 * Create a transmittal with items and recipients in a single D1 batch.
 * Inserts: 1 transmittal + N items + N recipients + N acks.
 *
 * Ownership gate (EBATT-506): the first DB call is the comms project gate
 * (verifyCommsProjectOwnership, project-gate.ts), which decides the namespace. A
 * denial returns PROJECT_NOT_FOUND before a transmittal number is assigned or
 * anything is written. See docs/adrs/ADR-0010-transmittal-project-namespace.md.
 *
 * Version caller-ownership (EBATT-506 §4.3): next, every distinct
 * items[].versionId must resolve to a project_contexts project the caller
 * owns (allVersionsCallerOwned). A shortfall returns the same
 * PROJECT_NOT_FOUND, again before numbering or any write. This is NOT a
 * project-consistency check — see transmittal-authz.ts and ADR-0010 Decision 3.
 *
 * Recipients (EBATT-506 §4.4): last, every recipient's partyId must pass shape
 * validation for its deliveryMethod, and every PORTAL id must exist in
 * manufacturers(id) (validateRecipients). A failure returns INVALID_RECIPIENT,
 * still before numbering or any write. Shape + existence only — WEAKER than
 * AC#4: it does not relate the party to the project (ADR-0010 Decision 4).
 */
export async function createTransmittal(
  db: D1Database,
  input: CreateTransmittalInput,
  ctx: ProjectAuthContext
): Promise<CreateTransmittalResult> {
  // The comms project gate (project-gate.ts) decides the namespace; see ADR-0010.
  const owns = await verifyCommsProjectOwnership(db, ctx, input.projectId);
  if (!owns) return { ok: false, reason: 'PROJECT_NOT_FOUND' };

  // VERSIONS: caller-ownership, NOT project-consistency — see transmittal-authz.ts and ADR-0010 Decision 3.
  const versionsOwned = await allVersionsCallerOwned(db, ctx, input.items.map((i) => i.versionId));
  if (!versionsOwned) return { ok: false, reason: 'PROJECT_NOT_FOUND' };

  // RECIPIENTS: shape + existence only — WEAKER than AC#4 (no party registry). See transmittal-authz.ts and ADR-0010 Decision 4.
  const recipientsValid = await validateRecipients(db, input.recipients);
  if (!recipientsValid) return { ok: false, reason: 'INVALID_RECIPIENT' };

  const transmittalId = crypto.randomUUID();
  const transmittalNo = await assignTransmittalNo(db, input.projectId);

  const stmts: Array<ReturnType<D1Database['prepare']>> = [
    db.prepare(
      `INSERT INTO transmittals (id, project_id, transmittal_no, subject, purpose_code, issued_by, due_ack_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      transmittalId, input.projectId, transmittalNo,
      input.subject, input.purposeCode, input.issuedBy,
      input.dueAckAt ?? null
    ),
  ];

  for (const item of input.items) {
    const itemId = crypto.randomUUID();
    stmts.push(
      db.prepare(
        `INSERT INTO transmittal_items (id, transmittal_id, version_id, required_action)
         VALUES (?, ?, ?, ?)`
      ).bind(itemId, transmittalId, item.versionId, item.requiredAction)
    );
  }

  for (const recipient of input.recipients) {
    const recipientId = crypto.randomUUID();
    stmts.push(
      db.prepare(
        `INSERT INTO transmittal_recipients (id, transmittal_id, party_id, delivery_method)
         VALUES (?, ?, ?, ?)`
      ).bind(recipientId, transmittalId, recipient.partyId, recipient.deliveryMethod)
    );
    const ackId = crypto.randomUUID();
    stmts.push(
      db.prepare(
        `INSERT INTO transmittal_acks (id, recipient_id)
         VALUES (?, ?)`
      ).bind(ackId, recipientId)
    );
  }

  await db.batch(stmts);
  return { ok: true, transmittalId };
}

// --- List transmittals ---

/**
 * List all transmittals for a project, sorted by issued_at desc.
 */
export async function listTransmittals(
  db: D1Database,
  projectId: string
): Promise<Array<Omit<Transmittal, 'items' | 'recipients'>>> {
  const { results } = await db
    .prepare(
      `SELECT * FROM transmittals WHERE project_id = ? ORDER BY issued_at DESC`
    )
    .bind(projectId)
    .all<TransmittalRow>();

  return (results ?? []).map(mapTransmittalRow);
}

// --- Get single transmittal with items + recipients ---

/**
 * Get a transmittal by ID with items and recipients populated.
 * Uses 3 sequential queries (transmittal, items, recipients+acks).
 */
export async function getTransmittal(
  db: D1Database,
  transmittalId: string
): Promise<Transmittal | null> {
  const row = await db
    .prepare('SELECT * FROM transmittals WHERE id = ?')
    .bind(transmittalId)
    .first<TransmittalRow>();

  if (!row) return null;

  const { results: itemRows } = await db
    .prepare('SELECT * FROM transmittal_items WHERE transmittal_id = ?')
    .bind(transmittalId)
    .all<TransmittalItemRow>();

  const { results: recipientRows } = await db
    .prepare(
      `SELECT r.*, a.ack_status, a.acked_at
       FROM transmittal_recipients r
       LEFT JOIN transmittal_acks a ON a.recipient_id = r.id
       WHERE r.transmittal_id = ?`
    )
    .bind(transmittalId)
    .all<RecipientWithAck>();

  return {
    ...mapTransmittalRow(row),
    items: (itemRows ?? []).map(mapItemRow),
    recipients: (recipientRows ?? []).map(mapRecipientRow),
  };
}

// --- Acknowledge transmittal ---

interface AckInput {
  recipientId: string;
  partyId: string;
  ackStatus: 'ACKED' | 'REJECTED';
  ackNotes?: string;
}

/**
 * Acknowledge (or reject) a transmittal receipt.
 * Validates that the party_id matches the recipient before updating.
 */
// --- List transmittals for a recipient (manufacturer-scoped) ---

/**
 * Transmittal summary returned by listTransmittalsForRecipient.
 * Includes the recipient row ID needed for the ack endpoint.
 */
export interface RecipientTransmittalSummary {
  id: string;
  transmittalNo: string;
  subject: string;
  purposeCode: PurposeCode;
  issuedAt: number;
  dueAckAt: number | null;
  recipientId: string;
  ackStatus: AckStatus;
  ackedAt: number | null;
  supersededAt: number | null; // EBATT-289 — epoch set by the NO_RESPONSE sweep, else null
  issuedByName: string;
}

/**
 * The first instant an issuer's name may be shown to a manufacturer (EBATT-873 amendment 4).
 * transmittals.issued_at is epoch SECONDS (0106), so the comparison below is in seconds.
 */
export const ISSUER_NAME_SHOWN_FROM = "2026-12-05T00:00:00Z";
export const ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS = Math.floor(
  Date.parse(ISSUER_NAME_SHOWN_FROM) / 1000,
);

/** A trimmed value, or "" when blank/null/containing "@" (P01's snapshot rule, amendment 3). */
function cleanIssuerPart(value: string | null): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed === "" || trimmed.includes("@") ? "" : trimmed;
}

/** "First Last (Company)", then "First Last", then "Company", then "Name not given". Never an id. */
export function formatIssuerName(
  firstName: string | null,
  lastName: string | null,
  companyName: string | null,
): string {
  const person = [cleanIssuerPart(firstName), cleanIssuerPart(lastName)]
    .filter((part) => part !== "")
    .join(" ");
  const company = cleanIssuerPart(companyName);
  if (person !== "") return company === "" ? person : `${person} (${company})`;
  return company === "" ? "Name not given" : company;
}

/** formatIssuerName for rows issued on/after the cutoff; older rows stay anonymous. */
export function issuerNameFor(
  issuedAt: number,
  firstName: string | null,
  lastName: string | null,
  companyName: string | null,
): string {
  if (!Number.isFinite(issuedAt) || issuedAt < ISSUER_NAME_SHOWN_FROM_EPOCH_SECONDS) {
    return "Name not given";
  }
  return formatIssuerName(firstName, lastName, companyName);
}

/**
 * List transmittals where a given party is a recipient.
 * JOINs transmittals + transmittal_recipients + transmittal_acks,
 * filtered by party_id. Sorted by issued_at desc.
 */
export async function listTransmittalsForRecipient(
  db: D1Database,
  partyId: string
): Promise<RecipientTransmittalSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.transmittal_no, t.subject, t.purpose_code,
              t.issued_at, t.due_ack_at, t.superseded_at,
              r.id AS recipient_id,
              COALESCE(a.ack_status, 'PENDING') AS ack_status,
              a.acked_at,
              u.first_name AS issuer_first_name,
              u.last_name AS issuer_last_name,
              u.company_name AS issuer_company_name
       FROM transmittals t
       JOIN transmittal_recipients r ON r.transmittal_id = t.id
       LEFT JOIN transmittal_acks a ON a.recipient_id = r.id
       LEFT JOIN users u ON u.id = t.issued_by
       WHERE r.party_id = ?
       ORDER BY t.issued_at DESC`
    )
    .bind(partyId)
    .all<{
      id: string;
      transmittal_no: string;
      subject: string;
      purpose_code: string;
      issued_at: number;
      due_ack_at: number | null;
      recipient_id: string;
      ack_status: string;
      acked_at: number | null;
      superseded_at: number | null;
      issuer_first_name: string | null;
      issuer_last_name: string | null;
      issuer_company_name: string | null;
    }>();

  return (results ?? []).map((row) => ({
    id: row.id,
    transmittalNo: row.transmittal_no,
    subject: row.subject,
    purposeCode: row.purpose_code as PurposeCode,
    issuedAt: row.issued_at,
    dueAckAt: row.due_ack_at,
    recipientId: row.recipient_id,
    ackStatus: (row.ack_status ?? 'PENDING') as AckStatus,
    ackedAt: row.acked_at,
    supersededAt: row.superseded_at,
    issuedByName: issuerNameFor(
      row.issued_at,
      row.issuer_first_name,
      row.issuer_last_name,
      row.issuer_company_name,
    ),
  }));
}

// --- Acknowledge transmittal ---

export async function ackTransmittal(
  db: D1Database,
  input: AckInput
): Promise<{ success: boolean; error?: string }> {
  const recipient = await db
    .prepare('SELECT party_id FROM transmittal_recipients WHERE id = ?')
    .bind(input.recipientId)
    .first<{ party_id: string }>();

  if (!recipient) {
    return { success: false, error: 'Recipient not found' };
  }

  if (recipient.party_id !== input.partyId) {
    return { success: false, error: 'Party ID does not match recipient' };
  }

  const now = Math.floor(Date.now() / 1000);

  const result = await db
    .prepare(
      `UPDATE transmittal_acks
       SET ack_status = ?, acked_at = ?, acked_by = ?, ack_notes = ?
       WHERE recipient_id = ? AND ack_status = 'PENDING'`
    )
    .bind(
      input.ackStatus, now, input.partyId,
      input.ackNotes ?? null, input.recipientId
    )
    .run();

  if (result.meta.changes === 0) {
    return { success: false, error: 'Acknowledgment already finalized' };
  }

  return { success: true };
}
