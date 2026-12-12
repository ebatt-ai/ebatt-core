/**
 * sql-string-literals.ts — extract the string literals of a TS/TSX source file.
 *
 * EBATT-673 (A10) split this out of `scripts/org-scope-guard.ts` so the guard
 * stays inside the sprint budget. The guard needs the *contents* of every
 * string literal, including templates with `${…}` interpolations, because the
 * org-owned SQL statements it looks for live in exactly those. A regex over the
 * whole file cannot do that: comments, nested templates and `${…}` expressions
 * that contain quotes all defeat it, so this is a single-pass character
 * scanner.
 *
 * `text` is the raw source between the delimiters, with `${…}` kept verbatim
 * (nested literals inside an interpolation are emitted separately as well).
 * Comments are skipped, not returned. JSX text is not a string literal and is
 * not returned; JSX attribute strings are (harmless to the caller).
 *
 * A `'…'` or `"…"` string that is still open at a raw newline ends there, so a
 * mis-read quote cannot swallow the rest of the file. A template still open at
 * end of input is reported through `unterminatedTemplateLine`; the guard fails
 * closed on it.
 */

/** One string literal in a TS/TSX source: raw text between the delimiters, `${…}` kept verbatim. */
export interface SourceLiteral {
  /** 1-based line on which the literal's opening delimiter sits. */
  line: number;
  /** Raw source between the delimiters. */
  text: string;
}

/** Result of extractStringLiterals: the literals found and any template left open at EOF. */
export interface ExtractResult {
  literals: SourceLiteral[];
  /** Line of a template literal still open at EOF, or `null` when all are closed. */
  unterminatedTemplateLine: number | null;
}

const REGEX_PRECEDERS = "(,=:[!&|?{};+-*%<>~^";

const REGEX_KEYWORDS = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
]);

const WORD_CHAR = /[A-Za-z0-9_$]/;

/** Every string literal in `source`, in order; comments are skipped, not returned. */
export function extractStringLiterals(source: string): ExtractResult {
  const literals: SourceLiteral[] = [];
  let pos = 0;
  let line = 1;
  let unterminatedTemplateLine: number | null = null;

  function advance(count: number): void {
    const end = Math.min(source.length, pos + count);
    for (let i = pos; i < end; i += 1) {
      if (source[i] === "\n") line += 1;
    }
    pos = end;
  }

  function previousNonWhitespace(start: number): string | null {
    for (let i = start - 1; i >= 0; i -= 1) {
      if (!/\s/.test(source[i])) return source[i];
    }
    return null;
  }

  function previousWord(start: number): string {
    let i = start - 1;
    while (i >= 0 && /\s/.test(source[i])) i -= 1;
    const end = i + 1;
    while (i >= 0 && WORD_CHAR.test(source[i])) i -= 1;
    return source.slice(i + 1, end);
  }

  /**
   * M1: a `/` in a JSX closing tag (`</div>`, `</>`) or in a self-closing tag
   * after an expression attribute (`{x} />`) is plain code, not the start of a
   * regex literal. Without this, `startsRegex()` reads it as a regex and runs
   * to the next `/` on the line, swallowing any literal after it.
   * Known limit: `/` in JSX text after `}` (`{a} / {b}`) is still mis-read.
   */
  function isJsxSlash(): boolean {
    const prev = previousNonWhitespace(pos);
    if (prev === "<") return true;
    return source[pos + 1] === ">" && prev === "}";
  }

  /** Regex literal when the preceding token can only start an expression. */
  function startsRegex(): boolean {
    const prev = previousNonWhitespace(pos);
    if (prev === null) return true;
    if (REGEX_PRECEDERS.includes(prev)) return true;
    return REGEX_KEYWORDS.has(previousWord(pos));
  }

  function scanQuoted(quote: string): void {
    const startLine = line;
    const start = pos + 1;
    const literal: SourceLiteral = { line: startLine, text: "" };
    literals.push(literal);
    advance(1);
    while (pos < source.length) {
      const c = source[pos];
      if (c === "\\") {
        advance(2);
      } else if (c === quote) {
        literal.text = source.slice(start, pos);
        advance(1);
        return;
      } else if (c === "\n") {
        // Unterminated: end at the raw newline, leaving later literals visible.
        literal.text = source.slice(start, pos);
        return;
      } else {
        advance(1);
      }
    }
    literal.text = source.slice(start, pos);
  }

  function scanRegex(): void {
    advance(1); // opening /
    let inClass = false;
    while (pos < source.length) {
      const c = source[pos];
      if (c === "\\") {
        advance(2);
      } else if (c === "\n") {
        return;
      } else if (c === "[") {
        inClass = true;
        advance(1);
      } else if (c === "]") {
        inClass = false;
        advance(1);
      } else if (c === "/" && !inClass) {
        advance(1);
        while (pos < source.length && /[a-z]/i.test(source[pos])) advance(1);
        return;
      } else {
        advance(1);
      }
    }
  }

  function scanTemplate(): void {
    const startLine = line;
    const start = pos + 1;
    const literal: SourceLiteral = { line: startLine, text: "" };
    literals.push(literal);
    advance(1);
    while (pos < source.length) {
      const c = source[pos];
      if (c === "\\") {
        advance(2);
      } else if (c === "`") {
        literal.text = source.slice(start, pos);
        advance(1);
        return;
      } else if (c === "$" && source[pos + 1] === "{") {
        advance(2);
        scanCode(true);
      } else {
        advance(1);
      }
    }
    literal.text = source.slice(start, pos);
    if (unterminatedTemplateLine === null) unterminatedTemplateLine = startLine;
  }

  /** Scan code; with `stopAtBraceClose`, return after the matching `}`. */
  function scanCode(stopAtBraceClose: boolean): void {
    let depth = 0;
    while (pos < source.length) {
      const c = source[pos];
      const next = source[pos + 1];
      if (c === "/" && next === "/") {
        advance(2);
        while (pos < source.length && source[pos] !== "\n") advance(1);
      } else if (c === "/" && next === "*") {
        advance(2);
        while (pos < source.length && !(source[pos] === "*" && source[pos + 1] === "/")) {
          advance(1);
        }
        if (pos < source.length) advance(2);
      } else if (c === "'" || c === '"') {
        scanQuoted(c);
      } else if (c === "`") {
        scanTemplate();
      } else if (c === "{") {
        depth += 1;
        advance(1);
      } else if (c === "}") {
        if (stopAtBraceClose && depth === 0) {
          advance(1);
          return;
        }
        if (depth > 0) depth -= 1;
        advance(1);
      } else if (c === "/" && isJsxSlash()) {
        advance(1);
      } else if (c === "/" && startsRegex()) {
        scanRegex();
      } else {
        advance(1);
      }
    }
  }

  scanCode(false);
  return { literals, unterminatedTemplateLine };
}
