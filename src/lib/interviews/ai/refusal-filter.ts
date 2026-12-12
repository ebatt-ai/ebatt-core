/**
 * The refusal filter for the AI answer writer (EBATT-848, owner ruling 2026-12-02: "Refusal
 * filter + one-message rule", #2726). EBATT-842 limited the tool to `answered`; the live model
 * still cited refusals as answers ("I'd prefer not to say."). A short cited text that contains a
 * refusal phrase is not an answer, so the writer returns `not_an_answer` and writes nothing.
 *
 * Matching reads a normalised copy: lowercased, apostrophes removed ("doesn't" -> "doesnt"),
 * every other non-alphanumeric run collapsed to one space ("n/a" -> "n a"). Phrases match on word
 * boundaries, so "passive" and "skipper" do not match "pass" and "skip", while "pass on that"
 * does. Only a text of at most REFUSAL_MAX_WORDS words can be a refusal: a longer answer may
 * mention a phrase in passing and is never filtered, and a bare "No" is a real answer. This
 * module logs nothing, imports nothing and performs no I/O.
 */

/** The longest normalised text (in words) that can be a refusal; a longer message is never filtered. */
export const REFUSAL_MAX_WORDS = 12;

/** Refusal phrases after `normalise`: lower-case, apostrophes removed. */
const REFUSAL_PHRASES = [
  "prefer not",
  "rather not",
  "not say",
  "not to say",
  "no comment",
  "pass on that",
  "ill pass",
  "i pass",
  "pass on this",
  "pass on this one",
  "skip this",
  "skip that",
  "skip it",
  "skip this one",
  "lets skip",
  "i decline",
  "decline to answer",
  "decline to say",
  "decline to comment",
  "n a",
  "not applicable",
  "doesnt apply",
  "does not apply",
  "not relevant",
] as const;

/** Lowercase, drop apostrophes, collapse every other non-alphanumeric run to one space. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** One phrase as a word-boundary pattern over a normalised text. */
function phrasePattern(phrase: string): RegExp {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`);
}

const REFUSAL_PATTERNS = REFUSAL_PHRASES.map(phrasePattern);

/**
 * True when this text is a refusal: at most REFUSAL_MAX_WORDS words after normalisation and it
 * contains one of REFUSAL_PHRASES on a word boundary. An empty text, a bare "No" and a longer
 * answer are false.
 */
export function isRefusal(text: string): boolean {
  const normalised = normalise(text);
  if (normalised === "") return false;
  if (normalised.split(" ").length > REFUSAL_MAX_WORDS) return false;
  return REFUSAL_PATTERNS.some((pattern) => pattern.test(normalised));
}
