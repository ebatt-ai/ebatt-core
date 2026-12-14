/**
 * EBATT-991 — display formatting for the CHAT_TRANSCRIPT PDF.
 *
 * The stored shapes this module reads are written by
 * `persistAssistantTurn` (`src/lib/ai/chat-turn-parts.ts:126-152`):
 *   - `role:'tool'` `content_json` is a one-element array holding a
 *     `PersistedToolResult`; `tool_results_json` is the result as one object.
 *   - every other row's `content_json` is the Vercel AI SDK content array.
 *
 * The module is pure: no React, no D1, no `@react-pdf` import, so the browser
 * renderer, the unit suite and the Node probe all exercise the same rules.
 */
import { toWinAnsiText } from '@/lib/drawings/winansi-text';

/** Longest tool excerpt printed; a longer one is truncated with an ellipsis. */
export const TOOL_EXCERPT_MAX_CHARS = 200;

/** One inline run of a printed line. `bold` is a real Helvetica-Bold run. */
export interface TranscriptRun {
  text: string;
  bold: boolean;
}

/** What a tool row's outcome claims: a refusal is never `ok` (A5). */
export type ToolStatus = 'ok' | 'error' | 'needs input';

/** A `role:'tool'` row rendered as one line: tool, outcome and an excerpt. */
export interface ToolResultSummary {
  toolName: string;
  status: ToolStatus;
  excerpt: string | null;
}

const TOOL_TEXT_KEYS = [
  'message',
  'error',
  'context',
  'summary',
  'reason',
  'text',
  'label',
  'title',
] as const;
const HEADING = /^#{1,6}\s+(.+?)\s*$/;
const BULLET = /^[-*+](?:\s+(.*))?$/;
const ORDERED = /^(\d+)\.(?:\s+(.*))?$/;
/** A quote marker, but not "> 1.75 V/cell", where ">" is the engineering sign. */
const QUOTE = /^>\s?(?![\s=+\-.\d])(.*)$/;
const TABLE_SEPARATOR = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const HORIZONTAL_RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;
/** Characters Helvetica (WinAnsi) lacks but this surface can spell in ASCII. */
const EXTRA_GLYPHS: Readonly<Record<string, string>> = {
  '≈': '~',
  '✓': 'yes',
  '✔': 'yes',
  '✗': 'no',
  '✘': 'no',
  '✖': 'no',
};

/**
 * Make `text` printable in unembedded Helvetica (WinAnsi). `≈ ✓ ✔ ✗ ✘ ✖` get
 * a local ASCII spelling; everything else goes through the shared choke point,
 * so `≥` prints `>=` and `→` prints `->`.
 */
export function printable(text: string): string {
  return toWinAnsiText(text.replace(/[≈✓✔✖-✘]️?/g, (ch) => EXTRA_GLYPHS[ch[0]]));
}

/** A non-null, non-array object. */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The first printable text found in a tool output/error, or null. Never raw JSON. */
function excerpt(value: unknown): string | null {
  const candidates = isRecord(value) ? TOOL_TEXT_KEYS.map((key) => value[key]) : [value];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const text = candidate.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const clipped =
      text.length > TOOL_EXCERPT_MAX_CHARS ? `${text.slice(0, TOOL_EXCERPT_MAX_CHARS)}…` : text;
    return printable(clipped);
  }
  return null;
}

/** A tool that returned a refusal did not do the work, so it is never "ok". */
function outcome(output: unknown): ToolStatus {
  if (!isRecord(output)) return 'ok';
  if (output.needsInput === true || output.needsConfirmation === true) return 'needs input';
  return (typeof output.error === 'string' && output.error.trim()) || output.success === false
    ? 'error'
    : 'ok';
}

/**
 * Parse one stored tool outcome into the one-line summary the PDF prints.
 * Accepts the object shape and the legacy one-element content array. Malformed
 * JSON and an unknown `type` return null, so a raw string is never printed.
 */
export function summariseToolResult(json: string | null): ToolResultSummary | null {
  if (!json) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!isRecord(first)) return null;
  const toolName = typeof first.toolName === 'string' && first.toolName ? first.toolName : 'tool';
  if (first.type === 'tool-error') {
    return { toolName, status: 'error', excerpt: excerpt(first.errorText) };
  }
  if (first.type === 'tool-result') {
    return { toolName, status: outcome(first.output), excerpt: excerpt(first.output) };
  }
  return null;
}

/** Strip the remaining markdown markers from a plain segment and make it printable. */
function plain(segment: string): string {
  return printable(
    segment
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)')
      .replace(/(^|[^\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g, '$1$2')
      .replace(/\*\*/g, ''),
  );
}

/**
 * Split one line into plain and bold runs. Code spans print verbatim; `**…**`
 * and `***…***` are bold; `digit**digit` is a power and prints as `^`; an
 * unmatched `**` leaves no asterisks.
 */
export function inlineRuns(line: string): TranscriptRun[] {
  const runs: TranscriptRun[] = [];
  const push = (text: string, bold: boolean): void => {
    if (text) runs.push({ text, bold });
  };
  for (const [i, part] of line.split(/`([^`]+)`/).entries()) {
    const source = part.replace(/(\d)\*\*(?=\d)/g, '$1^');
    if (i % 2 === 1) {
      push(printable(source.replace(/\*\*/g, '^')), false);
      continue;
    }
    for (const [j, segment] of source.split(/\*{2,3}(\S(?:.*?\S)?)\*{2,3}/).entries()) {
      push(plain(segment), j % 2 === 1);
    }
  }
  return runs;
}

/** The cells of a table row, empty cells preserved so later values keep their column. */
function cells(row: string): string[] {
  return row
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

/** One non-table source line as its display line, or null when it is dropped. */
function blockLine(line: string): string | null {
  if (HORIZONTAL_RULE.test(line)) return null;
  const bullet = BULLET.exec(line);
  if (bullet) return bullet[1]?.trim() ? `• ${bullet[1].trim()}` : null;
  const ordered = ORDERED.exec(line);
  if (ordered) return ordered[2]?.trim() ? `${ordered[1]}. ${ordered[2].trim()}` : null;
  return HEADING.exec(line)?.[1] ?? QUOTE.exec(line)?.[1] ?? line;
}

/**
 * Markdown in a stored reply → display lines. Headings, quote markers and
 * horizontal rules are removed; list markers are normalised; a real table
 * (header row plus a delimiter row with the same cell count) is joined with
 * ` · ` and empty cells print `–`. A single `*` or `>` that is an operator is
 * never removed (A4).
 */
export function transcriptLines(text: string): string[] {
  const source = text.split('\n').map((line) => line.trim());
  const lines: string[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const separator = source[i + 1] ?? '';
    const isTable =
      source[i].includes('|') &&
      TABLE_SEPARATOR.test(separator) &&
      cells(separator).length === cells(source[i]).length;
    if (!isTable) {
      const line = source[i] ? blockLine(source[i]) : null;
      if (line) lines.push(line);
      continue;
    }
    const row = (r: string): string => cells(r).map((cell) => cell || '–').join(' · ');
    lines.push(row(source[i]));
    for (i += 2; i < source.length && source[i].includes('|'); i += 1) lines.push(row(source[i]));
    i -= 1;
  }
  return lines;
}

/**
 * Text parts only: tool calls are listed under the message, so their
 * `[tool-call x]` labels are not printed (A7). A string content, or an array of
 * `type:'text'` parts, is rendered; every other part is dropped. Malformed JSON
 * falls back to the raw text lines.
 */
export function messageLines(contentJson: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(contentJson);
  } catch {
    return transcriptLines(contentJson);
  }
  if (typeof parsed === 'string') return transcriptLines(parsed);
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((part) => {
    if (typeof part === 'string') return transcriptLines(part);
    return isRecord(part) && part.type === 'text' && typeof part.text === 'string'
      ? transcriptLines(part.text)
      : [];
  });
}
