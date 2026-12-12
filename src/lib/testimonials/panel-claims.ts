/**
 * EBATT-970 (testimonials-2026-12, TM_S3) — split the author's words into plain and matched
 * segments for the panel's highlight layer (PRD C13). The matches come either from checkClaims
 * with an empty names list (the four browser classes) or from the server's 422 (which may also
 * carry a names match). No term list, D1 or server-only module reaches the client.
 */
import type { ClaimClass, ClaimMatch } from "./claims";

export interface ClaimSegment {
  text: string;
  claimClass: ClaimClass | null;
}

/** Splits `words` at the match spans; out-of-range and overlapping spans are discarded. */
export function claimSegments(words: string, matches: readonly ClaimMatch[]): ClaimSegment[] {
  const spans = matches
    .filter(
      (match) =>
        Number.isInteger(match.start) &&
        Number.isInteger(match.end) &&
        match.start >= 0 &&
        match.end > match.start &&
        match.end <= words.length,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const segments: ClaimSegment[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) {
      segments.push({ text: words.slice(cursor, span.start), claimClass: null });
    }
    segments.push({ text: words.slice(span.start, span.end), claimClass: span.class });
    cursor = span.end;
  }
  if (cursor < words.length) segments.push({ text: words.slice(cursor), claimClass: null });
  return segments.length > 0 ? segments : [{ text: words, claimClass: null }];
}
