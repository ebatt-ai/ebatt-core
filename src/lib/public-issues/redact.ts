/**
 * The pure redactor (EBATT-921, F04; DESIGN §5). Every stored title and detail passes through
 * here before D1: patterns in code, then whole-word terms from D1. Each hit becomes `[removed]`;
 * `#123` is the one rewrite, to the source prefix and number. The leading widget prefix is the one
 * empty replacement. Over-redaction is the safe failure. The result carries hit KINDS only, never
 * matched text. No I/O, no clock, no environment.
 */

export const REDACTION_MARKER = "[removed]";
const MIN_TERM_CHARS = 4;

/** A string that has been through `redact`; the only form any caller may store (A2). */
export type RedactedText = string & { readonly __redacted: true };

/** What fired. `issue_reference` is the one rewrite; `term` is a D1 term. */
export type RedactionHitKind =
  | "widget_prefix"
  | "email"
  | "url"
  | "ipv4"
  | "ipv6"
  | "path"
  | "handle"
  | "token"
  | "phone"
  | "digits"
  | "currency"
  | "internal_code"
  | "issue_reference"
  | "term";

export interface Redaction {
  /** The text safe to store. */
  text: RedactedText;
  /** Distinct kinds in firing order; never the matched text. */
  hits: readonly RedactionHitKind[];
}

export interface RedactInput {
  text: string;
  /** Terms from loadRedactionTerms().redact; shorter than 4 characters are ignored. */
  terms: readonly string[];
  /** The source row's prefix; `#123` becomes `<prefix>-123`. */
  sourcePrefix: string;
}

interface Rule {
  kind: RedactionHitKind;
  pattern: RegExp;
}

/** Patterns in DESIGN §5 order: widget prefix first, paths before digit runs, codes last. */
const RULES: readonly Rule[] = [
  { kind: "widget_prefix", pattern: /^\[(?:bug|suggestion)\]\s+/i },
  { kind: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { kind: "url", pattern: /\bhttps?:\/\/[^\s<>"']+/gi },
  { kind: "ipv4", pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g },
  { kind: "ipv6", pattern: /(?<![:0-9a-f])(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?![:0-9a-f])/gi },
  {
    kind: "path",
    pattern:
      /(?:[A-Za-z]:\\|\/|\.{1,2}\/|(?:src|app|scripts|lib|migrations|docs|generated|public|workers|e2e|\.github)\/)[\w.@%+-]+(?:\/[\w.@%+-]+)*\/?/g,
  },
  { kind: "handle", pattern: /(?<![\w@])@[A-Za-z0-9_]{1,30}\b/g },
  { kind: "token", pattern: /\b[A-Za-z0-9+/_-]{20,}={0,2}/g },
  { kind: "phone", pattern: /\+\d[\d\s().-]{7,}\d|\(\d{2,4}\)\s*\d[\d\s-]{5,}\d/g },
  { kind: "digits", pattern: /\b\d{7,}\b/g },
  {
    kind: "currency",
    pattern: /(?:[$€£¥]|\b(?:USD|EUR|GBP|AUD|NZD|CAD|JPY|CNY|INR|ZAR)\b)\s?\d[\d,.]*/gi,
  },
  { kind: "internal_code", pattern: /\b(?:EBATT(?:-BUGFIX)?-\d+|OD-\d+|ADR-\d+)\b/gi },
  { kind: "issue_reference", pattern: /#(\d{1,7})\b/g },
];

/** A term as a whole-word, case-blind regex; regex metacharacters are literal. */
function termPattern(term: string): RegExp {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w])${escaped}(?![\\w])`, "gi");
}

/** True when a term of 4+ characters occurs whole-word and case-blind in `text`. */
export function matchesTerm(text: string, term: string): boolean {
  const trimmed = term.trim();
  if (trimmed.length < MIN_TERM_CHARS) return false;
  return termPattern(trimmed).test(text);
}

/** Distinct usable terms, longest first, so a longer name is not split by a shorter one. */
function usableTerms(terms: readonly string[]): string[] {
  const byLower = new Map<string, string>();
  for (const raw of terms) {
    const term = raw.trim();
    if (term.length < MIN_TERM_CHARS || term.toLowerCase() === "removed") continue;
    const key = term.toLowerCase();
    if (!byLower.has(key)) byLower.set(key, term);
  }
  return [...byLower.values()].sort((a, b) => b.length - a.length);
}

/** Redact one string; the returned `text` is the only form any caller may store. */
export function redact(input: RedactInput): Redaction {
  let text = input.text;
  const hits: RedactionHitKind[] = [];
  const record = (kind: RedactionHitKind): void => {
    if (!hits.includes(kind)) hits.push(kind);
  };
  for (const rule of RULES) {
    if (rule.kind === "widget_prefix") {
      text = text.replace(rule.pattern, () => {
        record(rule.kind);
        return "";
      });
      continue;
    }
    if (rule.kind === "issue_reference") {
      text = text.replace(rule.pattern, (_match: string, digits: string) => {
        record("issue_reference");
        return `${input.sourcePrefix}-${digits}`;
      });
      continue;
    }
    text = text.replace(rule.pattern, () => {
      record(rule.kind);
      return REDACTION_MARKER;
    });
  }
  for (const term of usableTerms(input.terms)) {
    text = text.replace(termPattern(term), () => {
      record("term");
      return REDACTION_MARKER;
    });
  }
  return { text: text as RedactedText, hits };
}
