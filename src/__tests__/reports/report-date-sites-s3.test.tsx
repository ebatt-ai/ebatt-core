/**
 * EBATT-935 Sprint 3 — the shared `ReportHeader` and the two remaining PDF
 * templates print their dates in the printer's zone, with the zone named
 * (OD-52 c), and the five Sprint 3 files no longer hold a hand-rolled
 * formatter.
 *
 * Every expectation derives from the helper on both sides, so the suite is
 * independent of the runner's `TZ` (plan T13). The source guard is the S2
 * shape (src/__tests__/reports/report-date-sites-s2.test.ts): it deliberately
 * permits bare `new Date().toISOString()` for stored `savedAt` values and
 * forbids only the three hand-rolled PRINT formatters.
 */
// @vitest-environment node
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Document, Page } from '@react-pdf/renderer';
import type { DocumentProps } from '@react-pdf/renderer';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import { ReportHeader } from '@/lib/reports/components';
import ChatTranscriptPDF from '@/components/ai/ChatTranscriptPDF';
import ExpertAdvicePDF from '@/components/comms/ExpertAdvicePDF';
import {
  reportDateLabel,
  reportDateTimeLabel,
  reportTimeZone,
} from '@/lib/reports/report-date';
import type { AiThreadRow, AiMessageRow } from '@/lib/ai/chat-store';
import type { ExpertAdvicePDFProps } from '@/components/comms/ExpertAdvicePDF';

const INSTANT = '2026-12-08T22:30:00.000Z';
const DATE_ONLY = '2026-08-20';

const ROOT = process.cwd();

/** Each Sprint 3 file and the helper name(s) it must call. */
const SITES: ReadonlyArray<{ path: string; helpers: readonly string[] }> = [
  { path: 'src/lib/reports/components.tsx', helpers: ['reportDateTimeLabel'] },
  { path: 'src/components/tools/LegacyIEEE485SizingCalculator.tsx', helpers: ['reportFileStamp'] },
  { path: 'src/components/tools/LegacyHydrogenVentingCalculator.tsx', helpers: ['reportFileStamp'] },
  {
    path: 'src/components/ai/ChatTranscriptPDF.tsx',
    helpers: ['reportDateLabel', 'reportDateTimeLabel'],
  },
  { path: 'src/components/comms/ExpertAdvicePDF.tsx', helpers: ['reportDateLabel'] },
];

/** The hand-rolled print formatters this sprint removed; none may return. */
const FORBIDDEN = [
  'toLocaleDateString(',
  'toISOString().slice(0, 10)',
  'toISOString().split("T")[0]',
] as const;

const readSource = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function headerDocument(generatedAt: string): React.ReactElement<DocumentProps> {
  return (
    <Document>
      <Page>
        <ReportHeader
          metadata={{
            title: 'T',
            reportType: 'purchase_order',
            generatedAt,
            reportId: 'X',
          }}
        />
      </Page>
    </Document>
  );
}

const FIRST_MESSAGE_AT = 1_767_225_600;
const LAST_MESSAGE_AT = 1_767_312_000;
const EXPORTED_AT = 1_767_398_400;
const SUBMITTED_AT = 1_700_000_000;
const ANSWERED_AT = 1_700_086_400;

function threadRow(): AiThreadRow {
  return {
    id: 'th-1',
    tenant_id: 'tenant-1',
    user_id: 'user-1',
    project_context_id: 'pc-1',
    status: 'active',
    total_turns: 2,
    last_compacted_at: null,
    last_message_at: LAST_MESSAGE_AT,
    created_at: FIRST_MESSAGE_AT,
    archived_at: null,
    deleted_at: null,
  };
}

function message(id: string, at: number, role: AiMessageRow['role'], text: string): AiMessageRow {
  return {
    id,
    thread_id: 'th-1',
    turn_index: at === FIRST_MESSAGE_AT ? 0 : 1,
    role,
    content_json: JSON.stringify([{ type: 'text', text }]),
    tool_calls_json: null,
    tool_results_json: null,
    model_id: null,
    created_at: at,
  };
}

function chatTranscriptDocument(): React.ReactElement<DocumentProps> {
  return React.createElement(ChatTranscriptPDF, {
    thread: threadRow(),
    messages: [
      message('m-1', FIRST_MESSAGE_AT, 'user', 'What busbar rating do I need?'),
      message('m-2', LAST_MESSAGE_AT, 'assistant', 'Use a 250A continuous-rated busbar.'),
    ],
    project: { name: 'DC-ALPHA', code: 'PRJ-AB12CD', stage: 2 },
    decisionsExtracted: ['250A busbar'],
    userName: 'Test User',
    generatedAt: EXPORTED_AT,
  }) as React.ReactElement<DocumentProps>;
}

function expertAdviceDocument(): React.ReactElement<DocumentProps> {
  const props: ExpertAdvicePDFProps = {
    question: 'What busbar rating do I need for a 480V DC string?',
    reply: 'Use a minimum 250A continuous-rated busbar.',
    project: { name: 'DC-ALPHA', code: 'PRJ-AB12CD', stage: 2 },
    expert: { name: 'Jordan Lee', role: 'Principal Electrical Engineer' },
    submittedAt: SUBMITTED_AT,
    answeredAt: ANSWERED_AT,
  };
  return React.createElement(ExpertAdvicePDF, props) as React.ReactElement<DocumentProps>;
}

describe('EBATT-935 Sprint 3 report dates in the printer\'s zone', () => {
  it(
    'should print the shared ReportHeader date in the resolved zone',
    async () => {
      const text = await renderText(headerDocument(INSTANT));
      expect(text).toContain(reportDateTimeLabel(INSTANT));
      expect(text).toContain(reportTimeZone());
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print a date-only generatedAt as stored, with no invented time',
    async () => {
      const text = await renderText(headerDocument(DATE_ONLY));
      expect(text).toContain(reportDateTimeLabel(DATE_ONLY));
      expect(text).not.toMatch(/2026-08-20 \d{2}:\d{2}/);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print the chat transcript export date, range and per-turn timestamp in the zone',
    async () => {
      const text = await renderText(chatTranscriptDocument());
      const firstLabel = reportDateLabel(FIRST_MESSAGE_AT * 1000);
      const lastLabel = reportDateLabel(LAST_MESSAGE_AT * 1000);
      expect(text).toContain(reportDateLabel(EXPORTED_AT * 1000));
      expect(text).toContain(reportDateTimeLabel(FIRST_MESSAGE_AT * 1000));
      // The template joins the two dates with "→"; pdf.js extracts Helvetica's
      // arrow glyph as a single punctuation char, so match the range
      // structurally rather than against the literal arrow.
      expect(text).toMatch(
        new RegExp(`${escapeRegExp(firstLabel)}\\s*\\S{1,3}\\s*${escapeRegExp(lastLabel)}`),
      );
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print the expert advice submitted and answered dates in the zone',
    async () => {
      const text = await renderText(expertAdviceDocument());
      expect(text).toContain(reportDateLabel(SUBMITTED_AT * 1000));
      expect(text).toContain(reportDateLabel(ANSWERED_AT * 1000));
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('EBATT-935 Sprint 3 report-date sites', () => {
  for (const site of SITES) {
    describe(site.path, () => {
      it('imports the shared report-date helper', () => {
        expect(readSource(site.path)).toMatch(/from ["'][^"']*report-date["']/);
      });

      it(`calls ${site.helpers.join(' / ')}`, () => {
        const source = readSource(site.path);
        for (const helper of site.helpers) {
          expect(source).toContain(`${helper}(`);
        }
      });

      it('holds no hand-rolled date formatter', () => {
        const source = readSource(site.path);
        for (const token of FORBIDDEN) {
          expect(source).not.toContain(token);
        }
      });
    });
  }
});
