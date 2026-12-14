/**
 * EBATT-991 §8.A runtime acceptance — legs RA-991a–f.
 *
 * WHAT THIS PROVES THAT THE UNIT SUITE CANNOT. The formatter suite renders a
 * synthetic document in-process. This probe seeds the REAL local D1 with a
 * 44-row thread, POSTs the REAL export route on a booted Workers preview, and
 * renders the route's own `result.input` through the REAL ChatTranscriptPDF,
 * reading the PDF back with unpdf:
 *   RA-991a  POST /api/v1/ai/threads/{id}/export-pdf returns 200 with 44
 *            messages whose turn_index is exactly 1..44 ascending.
 *   RA-991b  the rendered text holds ROW-0001..ROW-0044 in ascending order and
 *            contains no toolCallId, no tool-result and no `**`.
 *   RA-991c  tool rows read `interpretProjectDocument · ok · …` and
 *            `calculateIEEE485 · error · …`, and no `[tool-result]` is printed.
 *   RA-991d  markdown renders: `320 Ah` and `Result` present, no `##`, no `|--|`.
 *   RA-991e  the 150-line turn holds every LINE marker and no two text items on
 *            any page overlap (boxes from ONE getDocumentProxy pass).
 *   RA-991f  a needsInput refusal prints `needs input`, never `ok`.
 *
 * FIXTURE / CLEANUP. The `991e…` rows are owned by this probe and removed in
 * `finally`; only those ids are ever deleted. The shared identity and session
 * (`FIXTURE`) come from `scripts/seed-runtime-acceptance-e2e.ts`, which must
 * run first. `--seed-only` seeds, asserts the 44-row count, cleans up and exits
 * 0 — the builder's pre-handoff check that catches a bad SQL shape without a
 * preview. No model call: the preview binds no ANTHROPIC_API_KEY, so the
 * route's decisions step is skipped.
 *
 * Usage:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run preview -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- chat-transcript-pdf
 *   npx tsx scripts/verify-chat-transcript-pdf.ts --seed-only
 */
import { SESSION_CONFIG } from '../src/lib/auth/types';
import { messageLines } from '../src/lib/ai/transcript-format';
import type { ChatTranscriptPDFProps } from '../src/components/ai/ChatTranscriptPDF';
import { FIXTURE } from './seed-runtime-acceptance-e2e';
import { runSql } from './lib/ebatt-542-local-d1';
import { probeFetch } from './lib/probe-fetch';
import { createProbe, errorText } from './lib/probe-kit';
import { sqlInt, sqlLit } from './lib/probe-sql';

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:8788').replace(/\/$/, '');
const SEED_ONLY = process.argv.includes('--seed-only');
const TURNS = 44;
const BASE_AT = 1_767_225_600;
const LINE_COUNT = 150;
/** Boxes are shrunk by this many points before intersecting (adjacent inline runs). */
const BOX_SHRINK_PT = 1;

const PROJECT_ID = '991e0000-0000-4000-8000-000000000101';
const THREAD_ID = '991e0000-0000-4000-8000-000000000102';
const TOOL_TURNS = new Set([5, 12, 30]);

const probe = createProbe('EBATT-991');

function messageId(turn: number): string {
  return `991e0000-0000-4000-8000-${String(200 + turn).padStart(12, '0')}`;
}

function marker(turn: number): string {
  return `ROW-${String(turn).padStart(4, '0')}`;
}

/** The stored body for a non-tool turn. */
function bodyFor(turn: number): string {
  if (turn === 6) {
    const lines = Array.from({ length: LINE_COUNT }, (_, i) => `LINE${i}`);
    return [marker(6), ...lines].join('\n');
  }
  if (turn === 18) {
    return [
      marker(18),
      '## Result',
      '**320 Ah** required.',
      '| Item | Value |',
      '|--|--|',
      '| Capacity | 320 Ah |',
      '- one',
    ].join('\n');
  }
  return `${marker(turn)} body for turn ${turn}`;
}

/** One stored tool outcome, shaped exactly as `persistAssistantTurn` writes it. */
function toolResult(turn: number): Record<string, unknown> {
  if (turn === 5) {
    return {
      type: 'tool-result',
      toolCallId: 'toolu_991_a',
      toolName: 'interpretProjectDocument',
      input: { uploadId: 'u-991' },
      output: { message: `Extracted 12 fields from the spec. (${marker(5)})` },
    };
  }
  if (turn === 12) {
    return {
      type: 'tool-error',
      toolCallId: 'toolu_991_b',
      toolName: 'calculateIEEE485',
      input: {},
      errorText: `The saved profile is missing a load. (${marker(12)})`,
    };
  }
  return {
    type: 'tool-result',
    toolCallId: 'toolu_991_c',
    toolName: 'calculateIEEE485',
    input: {},
    output: {
      needsInput: true,
      missing: ['loads'],
      error: `The saved load profile is missing a load. (${marker(30)})`,
    },
  };
}

function cleanupSql(): string {
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM ai_message_feedback WHERE message_id IN
  (SELECT id FROM ai_messages WHERE thread_id = ${sqlLit(THREAD_ID)});
DELETE FROM ai_messages       WHERE thread_id = ${sqlLit(THREAD_ID)};
DELETE FROM ai_threads        WHERE id = ${sqlLit(THREAD_ID)};
DELETE FROM project_contexts  WHERE id = ${sqlLit(PROJECT_ID)};
`.trim();
}

function seedSql(): string {
  const rows: string[] = [];
  for (let turn = 1; turn <= TURNS; turn += 1) {
    const isTool = TOOL_TURNS.has(turn);
    const result = isTool ? toolResult(turn) : null;
    const content = isTool
      ? JSON.stringify([result])
      : JSON.stringify([{ type: 'text', text: bodyFor(turn) }]);
    const role = isTool ? 'tool' : turn % 2 === 0 ? 'assistant' : 'user';
    rows.push(
      `(${sqlLit(messageId(turn))}, ${sqlLit(THREAD_ID)}, ${sqlInt(turn)}, ${sqlLit(role)}, ` +
        `${sqlLit(content)}, NULL, ${result ? sqlLit(JSON.stringify(result)) : 'NULL'}, NULL, ` +
        `${sqlInt(BASE_AT + turn)})`,
    );
  }
  return `
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, project_code, created_at, updated_at)
VALUES
  (${sqlLit(PROJECT_ID)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)},
   'EBATT-991 transcript probe', 'battery', 'E2E-991', datetime('now'), datetime('now'));

INSERT INTO ai_threads
  (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
VALUES
  (${sqlLit(THREAD_ID)}, ${sqlLit(FIXTURE.tenantId)}, ${sqlLit(FIXTURE.userId)},
   ${sqlLit(PROJECT_ID)}, 'active', ${sqlInt(TURNS)}, ${sqlInt(BASE_AT + TURNS)}, ${sqlInt(BASE_AT)});

INSERT INTO ai_messages
  (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json, model_id, created_at)
VALUES
${rows.join(',\n')};
`.trim();
}

function cleanup(): void {
  runSql(cleanupSql());
}

function seed(): void {
  cleanup();
  runSql(seedSql());
}

let seeded = false;

interface Box {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface RenderedDocument {
  input: ChatTranscriptPDFProps;
  text: string;
  pageCount: number;
  pages: Box[][];
}

let inputPromise: Promise<ChatTranscriptPDFProps> | null = null;
let renderPromise: Promise<RenderedDocument> | null = null;

/** POST the real export route once and return its `result.input`. */
function loadInput(): Promise<ChatTranscriptPDFProps> {
  if (!inputPromise) {
    inputPromise = (async () => {
      const res = await probeFetch(
        `${BASE_URL}/api/v1/ai/threads/${THREAD_ID}/export-pdf`,
        {
          method: 'POST',
          headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}` },
        },
        { retries: 0, label: 'EBATT-991 POST export-pdf' },
      );
      if (res.status !== 200) throw new Error(`POST export-pdf returned ${res.status}`);
      const body = JSON.parse(res.text) as {
        success?: boolean;
        result?: { input?: ChatTranscriptPDFProps };
      };
      const input = body.result?.input;
      if (!input) throw new Error('export envelope has no result.input');
      return input;
    })();
  }
  return inputPromise;
}

/** Render `result.input` once; text and item boxes come from ONE proxy pass. */
function renderAll(): Promise<RenderedDocument> {
  if (!renderPromise) {
    renderPromise = (async () => {
      const input = await loadInput();
      const [{ createElement }, { renderToBuffer }, component, unpdf] = await Promise.all([
        import('react'),
        import('@react-pdf/renderer'),
        import('../src/components/ai/ChatTranscriptPDF'),
        import('unpdf'),
      ]);
      const element = createElement(component.default, input) as unknown as Parameters<
        typeof renderToBuffer
      >[0];
      const buffer = await renderToBuffer(element);
      const pdf = await unpdf.getDocumentProxy(new Uint8Array(buffer));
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
        input,
        text: parts.join(' ').replace(/\s+/g, ' ').trim(),
        pageCount: pdf.numPages,
        pages,
      };
    })();
  }
  return renderPromise;
}

/** Text items whose shrunk boxes intersect — an overprinted line, not an adjacent run. */
function overlappingPairs(boxes: Box[]): string[] {
  const hits: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX =
        a.x + BOX_SHRINK_PT < b.x + b.w - BOX_SHRINK_PT &&
        b.x + BOX_SHRINK_PT < a.x + a.w - BOX_SHRINK_PT;
      const overlapY =
        a.y + BOX_SHRINK_PT < b.y + b.h - BOX_SHRINK_PT &&
        b.y + BOX_SHRINK_PT < a.y + a.h - BOX_SHRINK_PT;
      if (overlapX && overlapY) hits.push(`${a.text} <> ${b.text}`);
    }
  }
  return hits;
}

function containsMarker(text: string, turn: number): number {
  return text.search(new RegExp(`${marker(turn)}(?!\\d)`));
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    seed();
    seeded = true;
    try {
      const [row] = runSql(
        `SELECT COUNT(*) AS count FROM ai_messages WHERE thread_id = ${sqlLit(THREAD_ID)};`,
      );
      const count = Number(row?.count ?? 0);
      if (count !== TURNS) throw new Error(`seeded ${count} rows, want ${TURNS}`);
      console.log(`[§8.A] EBATT-991 seed-only OK: ${count} ai_messages rows.`);
    } finally {
      if (seeded) {
        cleanup();
        seeded = false;
      }
    }
    return;
  }

  try {
    seed();
    seeded = true;
  } catch (err) {
    const detail = `seed failed: ${errorText(err)}`;
    for (const id of ['991a', '991b', '991c', '991d', '991e', '991f']) probe.fail(id, detail);
    try {
      if (seeded) cleanup();
    } catch (cleanupErr) {
      console.error(`EBATT-991: cleanup after a failed seed failed: ${errorText(cleanupErr)}`);
    }
    probe.finish();
    return;
  }

  try {
    await probe.leg('991a', async () => {
      const input = await loadInput();
      const messages = input.messages ?? [];
      if (messages.length !== TURNS) return `messages ${messages.length} (want ${TURNS})`;
      const expected = Array.from({ length: TURNS }, (_, i) => i + 1);
      const actual = messages.map((m) => m.turn_index);
      if (!actual.every((n, i) => n === expected[i])) {
        return `turn_index is not 1..44 ascending: ${actual.join(',')}`;
      }
      return null;
    });

    await probe.leg('991b', async () => {
      const { text } = await renderAll();
      let previous = -1;
      for (let turn = 1; turn <= TURNS; turn += 1) {
        const at = containsMarker(text, turn);
        if (at < 0) return `rendered text is missing ${marker(turn)}`;
        if (at <= previous) return `${marker(turn)} is out of order`;
        previous = at;
      }
      if (text.includes('toolCallId')) return 'rendered text contains toolCallId';
      if (text.includes('tool-result')) return 'rendered text contains tool-result';
      if (text.includes('**')) return 'rendered text contains **';
      return null;
    });

    await probe.leg('991c', async () => {
      const { text } = await renderAll();
      if (!text.includes('interpretProjectDocument · ok · Extracted 12 fields')) {
        return 'the tool-result row is not printed as interpretProjectDocument · ok · excerpt';
      }
      if (!text.includes('calculateIEEE485 · error · The saved profile is missing a load.')) {
        return 'the tool-error row is not printed as calculateIEEE485 · error · excerpt';
      }
      if (text.includes('[tool-result]')) return 'rendered text contains [tool-result]';
      return null;
    });

    await probe.leg('991d', async () => {
      const { text } = await renderAll();
      if (!text.includes('320 Ah')) return 'rendered text is missing 320 Ah';
      if (!text.includes('Result')) return 'rendered text is missing Result';
      if (text.includes('##')) return 'rendered text contains ##';
      if (text.includes('|--|')) return 'rendered text contains |--|';
      return null;
    });

    await probe.leg('991e', async () => {
      const { input, text, pages } = await renderAll();
      const longTurn = (input.messages ?? []).find((m) => m.turn_index === 6);
      if (!longTurn) return 'the seeded 150-line turn is missing from result.input';
      const lineCount = messageLines(longTurn.content_json).length;
      if (lineCount < 120) return `turn 6 has ${lineCount} lines (want at least 120)`;
      const missing: string[] = [];
      for (let i = 0; i < LINE_COUNT; i += 1) {
        if (!new RegExp(`LINE${i}(?!\\d)`).test(text)) missing.push(`LINE${i}`);
      }
      if (missing.length > 0) {
        return `rendered text is missing ${missing.length} line marker(s): ${missing.slice(0, 5).join(',')}`;
      }
      const clashes = pages.flatMap((boxes, index) =>
        overlappingPairs(boxes).map((hit) => `page ${index + 1}: ${hit}`),
      );
      if (clashes.length > 0) return `overlapping text items: ${clashes.slice(0, 3).join('; ')}`;
      return null;
    });

    await probe.leg('991f', async () => {
      const { text } = await renderAll();
      if (
        !text.includes(
          'calculateIEEE485 · needs input · The saved load profile is missing a load.',
        )
      ) {
        return 'the needsInput refusal is not printed as calculateIEEE485 · needs input · excerpt';
      }
      if (text.includes('calculateIEEE485 · ok')) return 'a refusal printed calculateIEEE485 · ok';
      return null;
    });
  } finally {
    try {
      if (seeded) {
        cleanup();
        seeded = false;
      }
    } catch (err) {
      console.error(`EBATT-991: cleanup failed: ${errorText(err)}`);
    }
  }

  probe.finish();
}

void main();
