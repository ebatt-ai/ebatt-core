/**
 * EBATT-961 (TM_S1) — claims@1: the submission-time claim check (PRD "The claims check").
 * A pure function over the author's words and the operator-loaded name list; it returns the
 * matched spans so the panel can highlight them. It is deliberately broad: a false refusal
 * costs a reword, a false pass publishes an unprovable claim on eBatt's home page (C4).
 * No D1, no server-only import and no Node builtin: TM_S3 runs the first four classes in
 * the browser; the names class is only ever given data on the server (C13).
 */
export const CLAIMS_VERSION = "claims@1";
export const CLAIM_CLASSES = [
  "compliance", "safety", "savings", "superlatives", "names",
] as const;
export type ClaimClass = (typeof CLAIM_CLASSES)[number];

/** The four classes the panel runs as the author types; names stay server-side (C13). */
export const PANEL_CLAIM_CLASSES = ["compliance", "safety", "savings", "superlatives"] as const;

export interface ClaimMatch {
  class: ClaimClass;
  start: number;
  end: number;
  text: string;
}

export interface ClaimCheckInput {
  words: string;
  /** loadRedactionTerms(...).redact; operator data, never a browser value (C13). */
  names: readonly string[];
  /** The author's own organisation and the company typed for the byline (C14). */
  exemptNames?: readonly string[];
  /** The home tenant's display name; eBatt's own name is always exempt (C13/C14). */
  homeTenantName?: string;
}

interface TextRule {
  class: ClaimClass;
  pattern: RegExp;
}

const TEXT_RULES: readonly TextRule[] = [
  {
    class: "compliance",
    pattern: /\b(?:complian(?:ce|t)|certif(?:ied|icate|ication)|approv(?:al|ed)|passed\s+(?:the\s+)?(?:inspection|audit)|audited|sign(?:ed)?[-\s]?off)\b/gi,
  },
  {
    class: "safety",
    pattern: /\b(?:saf(?:e|er|est|ety)|risk[-\s]?free|hazard(?:ous)?|fire|explosion|thermal\s+runaway)\b/gi,
  },
  {
    class: "savings",
    pattern: /\b\d+(?:\.\d+)?\s*(?:%|percent)|\b(?:two|three|four|five|six|ten|twenty|thirty|fifty|hundred)\s+(?:percent|per\s+cent)\b|[$£€]\s?\d|\b\d[\d,]*(?:\.\d+)?\s*(?:dollars?|pounds?|euros?|aud|usd|nzd)\b|\b\d+(?:\.\d+)?\s*[x×]\b|\b(?:two|three|four|five|six|ten|twenty|thirty|fifty|hundred)\s+times\b|\b(?:saved?|cut|reduced?|lowered?)(?:\s+\S+){0,5}\s+[$\d£€]/gi,
  },
  {
    // A2 — "only" is refused only as "the only"; a bare "only" is ordinary experience.
    class: "superlatives",
    pattern: /\b(?:the\s+)?best\b|\bthe\s+only\b|\b(?:better|cheaper|faster)\s+than\b/gi,
  },
];

const EBATT_NAMES = new Set(["ebatt", "ebatt.ai"]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A listed name is exempt when it equals an exempt term or is a whole-word part of one (C14). */
function coveredBy(name: string, term: string): boolean {
  if (term.length < 3) return false;
  if (name === term) return true;
  return new RegExp(`(?:^|\\W)${escapeRegex(name)}(?:\\W|$)`).test(term);
}

/** Word-bounded when the term ends in a word character, so a name does not hit a prefix. */
function nameSpans(words: string, name: string): ClaimMatch[] {
  const term = name.trim();
  if (term === "") return [];
  const left = /^\w/.test(term) ? "\\b" : "";
  const right = /\w$/.test(term) ? "\\b" : "";
  const pattern = new RegExp(`${left}${escapeRegex(term)}${right}`, "gi");
  return [...words.matchAll(pattern)].map((match) => ({
    class: "names" as const,
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
    text: match[0],
  }));
}

/** Every refusal in the words, sorted by position; an empty array is a pass. */
export function checkClaims(input: ClaimCheckInput): ClaimMatch[] {
  const matches: ClaimMatch[] = [];
  for (const rule of TEXT_RULES) {
    for (const match of input.words.matchAll(rule.pattern)) {
      const start = match.index ?? 0;
      matches.push({ class: rule.class, start, end: start + match[0].length, text: match[0] });
    }
  }
  const exempt = [...(input.exemptNames ?? []), input.homeTenantName ?? "", "eBatt", "eBatt.ai"]
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");
  for (const name of input.names) {
    const lower = name.trim().toLowerCase();
    if (lower === "" || EBATT_NAMES.has(lower)) continue;
    if (exempt.some((term) => coveredBy(lower, term))) continue;
    matches.push(...nameSpans(input.words, name));
  }
  return matches.sort((a, b) => a.start - b.start || a.end - b.end);
}
