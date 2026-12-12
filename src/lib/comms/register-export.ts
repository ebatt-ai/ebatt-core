/**
 * CSV export functions for transmittal and RFI registers.
 * Produces RFC 4180 compliant CSV strings.
 *
 * EBATT-029B Sprint 3.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  TransmittalRow,
  RfiRow,
  MessageRow,
} from './types';

/** Escape a value for RFC 4180 CSV. */
function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Build a CSV string from header + rows. */
function buildCsv(headers: string[], rows: string[][]): string {
  const headerLine = headers.map(csvEscape).join(',');
  const dataLines = rows.map((row) => row.map(csvEscape).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

/**
 * Export transmittal register as RFC 4180 CSV.
 * Columns: transmittal_no, subject, purpose_code, issued_by, issued_at, ack_summary
 */
export async function exportTransmittalRegister(
  db: D1Database,
  projectId: string,
): Promise<string> {
  const { results: transmittals } = await db
    .prepare(
      `SELECT * FROM transmittals WHERE project_id = ? ORDER BY issued_at DESC`,
    )
    .bind(projectId)
    .all<TransmittalRow>();

  const headers = [
    'transmittal_no', 'subject', 'purpose_code', 'issued_by', 'issued_at', 'ack_summary',
  ];

  const rows: string[][] = [];
  for (const t of transmittals ?? []) {
    // Get ack summary for this transmittal
    const ackResult = await db
      .prepare(
        `SELECT a.ack_status, COUNT(*) as cnt
         FROM transmittal_acks a
         JOIN transmittal_recipients r ON r.id = a.recipient_id
         WHERE r.transmittal_id = ?
         GROUP BY a.ack_status`,
      )
      .bind(t.id)
      .all<{ ack_status: string; cnt: number }>();

    const ackSummary = (ackResult.results ?? [])
      .map((r) => `${r.ack_status}:${r.cnt}`)
      .join(' ');

    rows.push([
      t.transmittal_no,
      t.subject,
      t.purpose_code,
      t.issued_by,
      new Date(t.issued_at * 1000).toISOString(),
      ackSummary,
    ]);
  }

  return buildCsv(headers, rows);
}

/**
 * Export RFI register as RFC 4180 CSV.
 * Columns: rfi_no, title, status, raised_by, raised_at, due_at, closed_at, response_count
 */
export async function exportRfiRegister(
  db: D1Database,
  projectId: string,
): Promise<string> {
  const { results: rfis } = await db
    .prepare(
      `SELECT * FROM rfis WHERE project_id = ? ORDER BY raised_at DESC`,
    )
    .bind(projectId)
    .all<RfiRow>();

  const headers = [
    'rfi_no', 'title', 'status', 'raised_by', 'raised_at', 'due_at', 'closed_at', 'response_count',
  ];

  const rows: string[][] = [];
  for (const r of rfis ?? []) {
    const countResult = await db
      .prepare('SELECT COUNT(*) as cnt FROM rfi_responses WHERE rfi_id = ?')
      .bind(r.id)
      .first<{ cnt: number }>();

    rows.push([
      r.rfi_no,
      r.title,
      r.status,
      r.raised_by_party_id,
      new Date(r.raised_at * 1000).toISOString(),
      r.due_at ? new Date(r.due_at * 1000).toISOString() : '',
      r.closed_at ? new Date(r.closed_at * 1000).toISOString() : '',
      String(countResult?.cnt ?? 0),
    ]);
  }

  return buildCsv(headers, rows);
}

/**
 * Export chronological communications log as RFC 4180 CSV.
 * Columns: sent_at, thread_type, subject, direction, from_party, body_preview
 */
export async function exportCommsLog(
  db: D1Database,
  projectId: string,
): Promise<string> {
  const { results: messages } = await db
    .prepare(
      `SELECT m.*, t.thread_type, t.subject
       FROM messages m
       JOIN threads t ON t.id = m.thread_id
       WHERE m.project_id = ?
       ORDER BY m.sent_at ASC`,
    )
    .bind(projectId)
    .all<MessageRow & { thread_type: string; subject: string }>();

  const headers = [
    'sent_at', 'thread_type', 'subject', 'direction', 'from_party', 'body_preview',
  ];

  const rows: string[][] = (messages ?? []).map((m) => [
    new Date(m.sent_at * 1000).toISOString(),
    m.thread_type,
    m.subject,
    m.direction,
    m.from_party_id,
    m.body.length > 200 ? m.body.slice(0, 200) + '...' : m.body,
  ]);

  return buildCsv(headers, rows);
}
