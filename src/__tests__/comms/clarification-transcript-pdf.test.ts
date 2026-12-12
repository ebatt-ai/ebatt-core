/**
 * EBATT-594 Sprint 1 (#1373 R1) — the pdf-lib clarification transcript.
 * Real renderer, nothing mocked. pdf-lib has no text extraction and Flate-encodes its
 * content streams, so drawn content is asserted on `transcriptLines` (the line model the
 * render loop draws) and the PDF itself on metadata, page count and bytes.
 */
import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  renderClarificationTranscriptPdf,
  transcriptLines,
  type ClarificationTranscript,
  type TranscriptMessage,
} from '@/lib/comms/clarification-transcript-pdf';

const SETTLED_AT = 1710000000; // 2024-03-09 16:00 UTC
const CREATED_AT = 1709827200; // 2024-03-07 16:00 UTC

function msg(i: number, body: string): TranscriptMessage {
  return {
    id: `msg-${i}`, fromPartyId: `party-${i}`, direction: 'OUTBOUND',
    channel: 'PORTAL', body, sentAt: CREATED_AT + i * 60,
  };
}

function transcript(overrides: Partial<ClarificationTranscript> = {}): ClarificationTranscript {
  return {
    threadId: 'thr-1', subject: 'Cable spec question', projectId: 'proj-1',
    createdAt: CREATED_AT, createdBy: 'user-owner-1',
    settledAt: SETTLED_AT, settledBy: 'system:cron',
    messages: [msg(1, 'Please confirm cable spec.'), msg(2, 'Confirmed: 35 mm².')],
    attachments: [],
    ...overrides,
  };
}

describe('renderClarificationTranscriptPdf', () => {
  it('should render byte-identical output for the same transcript and differ when settledAt changes', async () => {
    const a = await renderClarificationTranscriptPdf(transcript());
    const b = await renderClarificationTranscriptPdf(transcript());
    const c = await renderClarificationTranscriptPdf(transcript({ settledAt: SETTLED_AT + 60 }));
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(Buffer.from(a.bytes).equals(Buffer.from(c.bytes))).toBe(false);
  });

  it('should set title and settledAt dates and fit a 2-message thread on one page', async () => {
    const { bytes, pageCount } = await renderClarificationTranscriptPdf(transcript());
    // load() stamps ModDate with "now" unless told not to; read the dates as saved.
    const loaded = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(loaded.getTitle()).toBe('Vendor Clarification — Cable spec question');
    expect(loaded.getCreationDate()?.getTime()).toBe(SETTLED_AT * 1000);
    expect(loaded.getModificationDate()?.getTime()).toBe(SETTLED_AT * 1000);
    expect(pageCount).toBe(1);
    expect(loaded.getPageCount()).toBe(1);
  });

  it('should paginate a long thread and report the real page count', async () => {
    const messages = Array.from({ length: 120 }, (_, i) => msg(i, 'l1\nl2\nl3'));
    const { bytes, pageCount } = await renderClarificationTranscriptPdf(transcript({ messages }));
    expect(pageCount).toBeGreaterThan(1);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(pageCount);
  });

  it('should not throw on non-WinAnsi text, tabs, CRLF and an unbroken 600-char token', async () => {
    const hostile = `H₂ 変電所 🔋\tx\r\n${'x'.repeat(600)}`;
    const t = transcript({
      subject: hostile,
      messages: [{ ...msg(1, hostile), fromPartyId: hostile }],
      attachments: [{ versionId: 'dv-1', attachmentRole: 'SPEC', filename: hostile }],
    });
    const { bytes } = await renderClarificationTranscriptPdf(t);
    await expect(PDFDocument.load(bytes)).resolves.toBeDefined();
  });

  it('should render an empty thread on one page', async () => {
    const { pageCount } = await renderClarificationTranscriptPdf(
      transcript({ messages: [], attachments: [] }),
    );
    expect(pageCount).toBe(1);
  });
});

describe('transcriptLines', () => {
  it('should list opened/settled lines, bold message headers and attachments by filename or versionId', () => {
    const lines = transcriptLines(transcript({
      attachments: [{ versionId: 'dv-no-name', attachmentRole: 'SPEC', filename: null }],
    }));
    const texts = lines.map((l) => l.text);
    expect(texts).toContain('Settled: 2024-03-09 16:00 UTC by system:cron');
    expect(texts).toContain('Opened: 2024-03-07 16:00 UTC by user-owner-1');
    const headers = lines.filter((l) => l.text.startsWith('OUTBOUND · '));
    expect(headers).toHaveLength(2);
    for (const h of headers) {
      expect(h.bold).toBe(true);
      expect(h.text).toMatch(/^\S+ · \S+ · \S+ · \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
    }
    expect(texts.some((s) => s.includes('dv-no-name'))).toBe(true);
    const noAttachments = transcriptLines(transcript()).map((l) => l.text);
    expect(noAttachments.some((s) => s.startsWith('Attachments ('))).toBe(false);
  });

  it('should split a body on LF and CRLF and mark an empty thread', () => {
    const texts = transcriptLines(transcript({ messages: [msg(1, 'a\nb\r\nc')] })).map((l) => l.text);
    const at = texts.indexOf('a');
    expect(texts.slice(at, at + 3)).toEqual(['a', 'b', 'c']);
    const empty = transcriptLines(transcript({ messages: [] })).map((l) => l.text);
    expect(empty).toContain('Transcript (0 messages)');
    expect(empty).toContain('(no messages)');
  });
});
