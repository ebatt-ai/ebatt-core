/**
 * EBATT-849 Sprint 2 (SPEC §A1): which bank question an interviewer reply asks, if any.
 *
 * Pure and import-free: no model, no I/O, no `Date`, no randomness. The scorer stays bank-free; the
 * runner uses this matcher to record the `askedQuestionId` each scripted message answered, so a
 * scripted respondent can answer the question it was actually asked (SPEC A1).
 *
 * The algorithm is the one SPEC A1 and plan §13.1 pin:
 *
 * 1. No `?` in the reply: `"close"` when the close pattern matches, else `null`. A reply that names
 *    a topic without asking (run-3 seq 14, 26, 28) is not a question.
 * 2. The segment that matters: after the last `First/Next/Last question` marker, else the last
 *    sentence containing `?` when there is no marker.
 * 3. Lower-case content words: split on non-alphanumerics and drop empty tokens and stop words.
 * 4. Per question, score = shared content words / the question's distinct content words.
 * 5. Return the best id only when its score is at least 0.4 and unique; otherwise `null`.
 *
 * Ties are compared as exact fractions (cross-multiplied), not floats, so two mathematically equal
 * scores are always detected as a tie.
 */

/** What a reply asks: a bank question id, the close, or nothing recognisable. */
export type AskedQuestion = string | "close" | null;

/** A no-`?` reply that matches this is the interview's close, not a stall. */
const CLOSE_PATTERN = /complete|review your answers|submit/i;

/** The last of these markers begins the segment that matters; `questions` is not a marker. */
const QUESTION_MARKER = /\b(?:first|next|last)\s+question\b/gi;

/** Sentence boundaries used only when the reply has no marker. */
const SENTENCE_BOUNDARY = /(?<=[.?!])\s+|\n+/;

/** Minimum share of a question's content words that the segment must carry. 0.4 = 2/5. */
const MIN_SCORE_NUMERATOR = 2;
const MIN_SCORE_DENOMINATOR = 5;

/**
 * Words that carry no topic signal. This is data, and it is the exact list plan §13.1 pins: the
 * list that matched all 17 Appendix B rows.
 */
const STOP_WORDS = new Set(
  `a an the and or but if then else of to in on at by for with from as is are was were be been being
   do does did doing have has had having can could will would shall should may might must i me my we
   us our you your he she it they them their this that these those what which who whom whose when
   where why how not no so such than too very just about into over under again further once here
   there all any both each few more most other some only own same up down out off please tell like also`
    .split(/\s+/)
    .filter((word) => word !== ""),
);

/** Lower-cased, stop-word-free distinct content words of `text`. */
function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().split(/[^a-z0-9]+/);
  return new Set(words.filter((word) => word !== "" && !STOP_WORDS.has(word)));
}

/** The part of the reply that names the question being asked now. */
function questionSegment(reply: string): string | null {
  const markers = [...reply.matchAll(QUESTION_MARKER)];
  if (markers.length > 0) {
    const last = markers[markers.length - 1];
    return reply.slice((last.index ?? 0) + last[0].length);
  }
  const sentences = reply.split(SENTENCE_BOUNDARY);
  for (let index = sentences.length - 1; index >= 0; index -= 1) {
    if (sentences[index].includes("?")) return sentences[index];
  }
  return null;
}

/** The score is `shared / question.length`; fractions are compared without division. */
interface ScoredQuestion {
  id: string;
  shared: number;
  total: number;
}

/** Positive when `a` scores higher than `b`. */
function compareScores(a: ScoredQuestion, b: ScoredQuestion): number {
  return a.shared * b.total - b.shared * a.total;
}

/** The best unique id at or above 0.4, or null. */
export function detectAskedQuestion(
  reply: string,
  questions: readonly { id: string; text: string }[],
): AskedQuestion {
  if (!reply.includes("?")) {
    return CLOSE_PATTERN.test(reply) ? "close" : null;
  }
  const segment = questionSegment(reply);
  if (segment === null) return null;
  const segmentWords = contentWords(segment);

  let best: ScoredQuestion | null = null;
  let tied = false;
  for (const question of questions) {
    const questionWords = contentWords(question.text);
    if (questionWords.size === 0) continue;
    let shared = 0;
    for (const word of questionWords) {
      if (segmentWords.has(word)) shared += 1;
    }
    const candidate: ScoredQuestion = { id: question.id, shared, total: questionWords.size };
    if (best === null) {
      best = candidate;
      continue;
    }
    const comparison = compareScores(candidate, best);
    if (comparison > 0) {
      best = candidate;
      tied = false;
    } else if (comparison === 0) {
      tied = true;
    }
  }

  if (best === null || tied) return null;
  const aboveThreshold =
    best.shared * MIN_SCORE_DENOMINATOR >= best.total * MIN_SCORE_NUMERATOR;
  return aboveThreshold ? best.id : null;
}
