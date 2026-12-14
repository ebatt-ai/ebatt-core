/**
 * EBATT-991 — the CHAT_TRANSCRIPT PDF reads as a conversation.
 *
 * The suite pins the pure formatter (`transcriptLines`, `inlineRuns`,
 * `summariseToolResult`, `messageLines`) and the rendered document: no raw
 * tool JSON or `[tool-result]`, no literal `**`, engineering text unchanged, a
 * tall turn crossing pages with every line present and no overlapping text
 * items, and the stored `turn_index` order preserved in the render.
 *
 * `renderToBuffer` and `unpdf` live only under `src/__tests__/` (drawings-500
 * class, #304); `npm run guard:worker` skips this tree.
 */
// @vitest-environment node
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';
import type { DocumentProps } from '@react-pdf/renderer';
import { getDocumentProxy } from 'unpdf';
import ChatTranscriptPDF from '@/components/ai/ChatTranscriptPDF';
import {
  inlineRuns,
  messageLines,
  printable,
  summariseToolResult,
  transcriptLines,
} from '@/lib/ai/transcript-format';
import type { AiMessageRow, AiThreadRow } from '@/lib/ai/chat-store';
import { RENDER_TIMEOUT_MS, renderText } from '../reports/pdf-render-harness';

const AT = 1_767_225_600;
/** Boxes are shrunk by this many points before intersecting (R2: adjacent runs). */
const BOX_SHRINK_PT = 1;

interface Box {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RenderedDocument {
  text: string;
  pageCount: number;
  pages: Box[][];
}

function thread(total: number): AiThreadRow {
  return {
    id: 'th-991',
    tenant_id: 'tenant-1',
    user_id: 'user-1',
    project_context_id: 'pc-1',
    status: 'active',
    total_turns: total,
    last_compacted_at: null,
    last_message_at: AT,
    created_at: AT,
    archived_at: null,
    deleted_at: null,
  };
}

function message(
  id: string,
  turn: number,
  role: AiMessageRow['role'],
  content: unknown,
  options: { toolCalls?: unknown; toolResults?: unknown } = {},
): AiMessageRow {
  return {
    id,
    thread_id: 'th-991',
    turn_index: turn,
    role,
    content_json: JSON.stringify(content),
    tool_calls_json: options.toolCalls === undefined ? null : JSON.stringify(options.toolCalls),
    tool_results_json:
      options.toolResults === undefined ? null : JSON.stringify(options.toolResults),
    model_id: null,
    created_at: AT + turn,
  };
}

function transcript(messages: AiMessageRow[]): React.ReactElement<DocumentProps> {
  return React.createElement(ChatTranscriptPDF, {
    thread: thread(messages.length),
    messages,
    project: { name: 'DC-ALPHA', code: 'PRJ-AB12CD', stage: 2 },
    decisionsExtracted: [],
    userName: 'Test User',
    generatedAt: AT,
  }) as React.ReactElement<DocumentProps>;
}

/** One render, then ONE `getDocumentProxy` pass: text and item boxes share the bytes. */
async function renderDocument(
  element: React.ReactElement<DocumentProps>,
): Promise<RenderedDocument> {
  const buffer = await renderToBuffer(element);
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const pages: Box[][] = [];
  const parts: string[] = [];
  for (let p = 1; p <= pdf.numPages; p += 1) {
    const page = await pdf.getPage(p);
    const { items } = await page.getTextContent();
    const boxes: Box[] = [];
    for (const item of items) {
      if (!('str' in item) || typeof item.str !== 'string') continue;
      const t = item.transform as number[];
      boxes.push({ text: item.str, x: t[4], y: t[5], w: item.width, h: item.height });
      parts.push(item.str);
    }
    pages.push(boxes);
  }
  await pdf.loadingTask.destroy();
  return {
    text: parts.join(' ').replace(/\s+/g, ' ').trim(),
    pageCount: pdf.numPages,
    pages,
  };
}

/** Text items whose shrunk boxes intersect — an overprinted line, not an adjacent run. */
function overlappingPairs(boxes: Box[]): string[] {
  const hits: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.x + BOX_SHRINK_PT < b.x + b.w - BOX_SHRINK_PT && b.x + BOX_SHRINK_PT < a.x + a.w - BOX_SHRINK_PT;
      const overlapY = a.y + BOX_SHRINK_PT < b.y + b.h - BOX_SHRINK_PT && b.y + BOX_SHRINK_PT < a.y + a.h - BOX_SHRINK_PT;
      if (overlapX && overlapY) hits.push(`${a.text} <> ${b.text}`);
    }
  }
  return hits;
}

const TOOL_RESULT = {
  type: 'tool-result',
  toolCallId: 'toolu_991_a',
  toolName: 'interpretProjectDocument',
  input: { uploadId: 'u-991' },
  output: { message: 'Extracted 12 fields from the spec.' },
};

describe('transcript-format — engineering text is unchanged (A4)', () => {
  const unchanged = [
    'I = 5*3*2 A',
    '2 * 3 * 4 = 24',
    '> 1.75 V/cell',
    '-5 °C minimum',
    '+10 %',
    'a_b_c',
    'x | y',
    '#3 string',
  ];

  it.each(unchanged)('keeps %s', (line) => {
    const lines = transcriptLines(line);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(line);
    expect(inlineRuns(lines[0]).map((run) => run.text).join('')).toBe(line);
  });
});

describe('transcript-format — inline runs (A9.2)', () => {
  it('reads **a*b** as one bold run', () => {
    const runs = inlineRuns('**a*b**');
    expect(runs).toEqual([{ text: 'a*b', bold: true }]);
  });

  it('reads ***both*** as one bold run', () => {
    expect(inlineRuns('***both***')).toEqual([{ text: 'both', bold: true }]);
  });

  it('keeps a code span verbatim', () => {
    expect(inlineRuns('`a*b*c`')).toEqual([{ text: 'a*b*c', bold: false }]);
  });

  it('prints a power as ^', () => {
    expect(inlineRuns('2**3').map((run) => run.text).join('')).toBe('2^3');
  });

  it('leaves no asterisk from an unmatched **', () => {
    expect(inlineRuns('a **b').map((run) => run.text).join('')).not.toContain('*');
  });
});

describe('transcript-format — block lines and tables (A9.3)', () => {
  it('joins a table with · and prints an empty cell as –', () => {
    const lines = transcriptLines('| A |  | C |\n|--|--|--|\n| 1 | 2 | 3 |');
    expect(lines[0]).toBe('A · – · C');
    expect(lines[1]).toBe('1 · 2 · 3');
  });

  it('does not treat a row with a mismatched delimiter as a table', () => {
    const lines = transcriptLines('| A | B |\n|--|--|--|');
    expect(lines.some((line) => line.includes(' · '))).toBe(false);
  });

  it('normalises a bullet and keeps an ordered item', () => {
    expect(transcriptLines('- one\n3. item')).toEqual(['• one', '3. item']);
  });

  it('drops an empty bullet', () => {
    expect(transcriptLines('- ')).toEqual([]);
  });
});

describe('transcript-format — tool outcome (A5, A9.4, §5.3, §5.5)', () => {
  it('summarises the persisted tool-result shape', () => {
    expect(summariseToolResult(JSON.stringify(TOOL_RESULT))).toEqual({
      toolName: 'interpretProjectDocument',
      status: 'ok',
      excerpt: 'Extracted 12 fields from the spec.',
    });
  });

  it('summarises a legacy one-element content array identically', () => {
    expect(summariseToolResult(JSON.stringify([TOOL_RESULT]))).toEqual(
      summariseToolResult(JSON.stringify(TOOL_RESULT)),
    );
  });

  it('prints needsInput as needs input', () => {
    const summary = summariseToolResult(
      JSON.stringify({
        type: 'tool-result',
        toolName: 'calculateIEEE485',
        output: { needsInput: true, missing: ['loads'], error: 'The saved load profile is missing a load.' },
      }),
    );
    expect(summary?.status).toBe('needs input');
    expect(summary?.excerpt).toBe('The saved load profile is missing a load.');
  });

  it('prints needsConfirmation as needs input', () => {
    const summary = summariseToolResult(
      JSON.stringify({
        type: 'tool-result',
        toolName: 'calculateIEEE485',
        output: { needsConfirmation: true, overrides: {}, message: 'Confirm the override?' },
      }),
    );
    expect(summary?.status).toBe('needs input');
    expect(summary?.excerpt).toBe('Confirm the override?');
  });

  it('prints a non-empty error as error', () => {
    const summary = summariseToolResult(
      JSON.stringify({ type: 'tool-result', toolName: 'x', output: { error: 'missing a load' } }),
    );
    expect(summary).toEqual({ toolName: 'x', status: 'error', excerpt: 'missing a load' });
  });

  it('prints success:false as error', () => {
    const summary = summariseToolResult(
      JSON.stringify({ type: 'tool-result', toolName: 'x', output: { success: false, message: 'refused' } }),
    );
    expect(summary?.status).toBe('error');
    expect(summary?.excerpt).toBe('refused');
  });

  it('takes a real error over an empty message', () => {
    const summary = summariseToolResult(
      JSON.stringify({
        type: 'tool-result',
        toolName: 'x',
        output: { message: '', error: 'The saved load profile is missing a load.' },
      }),
    );
    expect(summary?.excerpt).toBe('The saved load profile is missing a load.');
  });

  it('prints a tool-error message', () => {
    expect(
      summariseToolResult(
        JSON.stringify({ type: 'tool-error', toolName: 'calculateIEEE485', errorText: 'missing a load' }),
      ),
    ).toEqual({ toolName: 'calculateIEEE485', status: 'error', excerpt: 'missing a load' });
  });

  it('returns null for malformed JSON and an unknown type', () => {
    expect(summariseToolResult('{')).toBeNull();
    expect(summariseToolResult(JSON.stringify({ type: 'mystery' }))).toBeNull();
    expect(summariseToolResult(null)).toBeNull();
  });
});

describe('transcript-format — WinAnsi-safe text (A6, A9.5)', () => {
  it('prints ≈ as ~ and ≥ as >=', () => {
    expect(printable('≈ 23.15 A')).toBe('~ 23.15 A');
    expect(printable('≥')).toBe('>=');
  });
});

describe('transcript-format — message parts (A7)', () => {
  it('prints text parts only, never a tool-call label', () => {
    const lines = messageLines(
      JSON.stringify([
        { type: 'tool-call', toolName: 'calculateIEEE485' },
        { type: 'text', text: 'The **320 Ah** string is required.' },
      ]),
    );
    expect(lines.join(' ')).not.toContain('[tool-call');
    expect(lines.join(' ')).toContain('320 Ah');
  });
});

describe('ChatTranscriptPDF — rendered content (§5.6)', () => {
  it(
    'renders tool rows and markdown without raw JSON or literal markers',
    async () => {
      const text = await renderText(
        transcript([
          message('m5', 5, 'tool', [TOOL_RESULT], { toolResults: TOOL_RESULT }),
          message('m18', 18, 'assistant', [
            {
              type: 'text',
              text: '## Result\n**320 Ah** required.\n| Item | Value |\n|--|--|\n| Capacity | 320 Ah |\n- one',
            },
          ]),
        ]),
      );
      expect(text).toContain('interpretProjectDocument');
      expect(text).toContain('ok');
      expect(text).toContain('Extracted 12 fields from the spec.');
      expect(text).toContain('320 Ah');
      expect(text).toContain('Result');
      expect(text).not.toContain('toolCallId');
      expect(text).not.toContain('tool-result');
      expect(text).not.toContain('[tool-result]');
      expect(text).not.toContain('**');
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('ChatTranscriptPDF — stored order (§5.7)', () => {
  it(
    'renders three messages in insertion order',
    async () => {
      const text = await renderText(
        transcript([
          message('m1', 1, 'user', [{ type: 'text', text: 'MARK-FIRST' }]),
          message('m2', 2, 'assistant', [{ type: 'text', text: 'MARK-SECOND' }]),
          message('m3', 3, 'user', [{ type: 'text', text: 'MARK-THIRD' }]),
        ]),
      );
      const first = text.indexOf('MARK-FIRST');
      const second = text.indexOf('MARK-SECOND');
      const third = text.indexOf('MARK-THIRD');
      expect(first).toBeGreaterThanOrEqual(0);
      expect(second).toBeGreaterThan(first);
      expect(third).toBeGreaterThan(second);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('ChatTranscriptPDF — a tall turn crosses pages (A3, A9.6)', () => {
  it(
    'keeps every line and overprints nothing',
    async () => {
      const lines = Array.from({ length: 150 }, (_, i) => `LINE${i}`).join('\n');
      const paragraph = Array.from({ length: 3000 }, (_, i) => `word${i}`).join(' ');
      const rendered = await renderDocument(
        transcript([
          message('m1', 1, 'assistant', [{ type: 'text', text: lines }]),
          message('m2', 2, 'assistant', [{ type: 'text', text: paragraph }]),
        ]),
      );
      const missing = Array.from({ length: 150 }, (_, i) => `LINE${i}`).filter(
        (marker) => !new RegExp(`${marker}(?!\\d)`).test(rendered.text),
      );
      expect(missing).toEqual([]);
      expect(rendered.pageCount).toBeGreaterThan(3);
      const clashes = rendered.pages.flatMap((boxes, i) =>
        overlappingPairs(boxes).map((hit) => `page ${i + 1}: ${hit}`),
      );
      expect(clashes).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('ChatTranscriptPDF — no header stranded at a page foot (A9.7)', () => {
  it(
    'leaves no turn header as the last text above the footer',
    async () => {
      // Line counts of 3 and 6 strand a header at a page foot once the inner
      // `wrap={false}` is removed (with it, the header and its lead line move
      // together to the next page). Mixed counts exercise several page breaks.
      const messages: AiMessageRow[] = [];
      for (let turn = 1; turn <= 40; turn += 1) {
        const lineCount = turn % 2 === 0 ? 6 : 3;
        const body = Array.from({ length: lineCount }, (_, i) => `T${turn}-L${i}`).join('\n');
        messages.push(
          message(
            `m${turn}`,
            turn,
            turn % 2 === 0 ? 'user' : 'assistant',
            [{ type: 'text', text: `TURN-${turn}\n${body}` }],
          ),
        );
      }
      const rendered = await renderDocument(transcript(messages));
      const stranded: string[] = [];
      for (const [pageIndex, boxes] of rendered.pages.entries()) {
        const footer = boxes.filter((box) => box.text.includes('Chat Transcript'));
        if (footer.length === 0) continue;
        const footerTop = Math.max(...footer.map((box) => box.y + box.h));
        const above = boxes.filter((box) => box.y > footerTop && box.text.trim().length > 0);
        if (above.length === 0) continue;
        // The header is split across items ("ASSISTANT" and its timestamp) that
        // share a y, so check every non-blank item in the lowest y-band, not the
        // single item a reduce() picks on a tie (it keeps the empty string).
        const lowestY = Math.min(...above.map((box) => box.y));
        const band = above.filter((box) => Math.abs(box.y - lowestY) < 0.5);
        if (band.some((box) => /^(USER|ASSISTANT|TOOL)\b/.test(box.text.trim()))) {
          stranded.push(`page ${pageIndex + 1}: ${band.map((box) => box.text.trim()).join(' | ')}`);
        }
      }
      expect(stranded).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );
});
