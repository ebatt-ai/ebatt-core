/**
 * Mutable text buffer for two-lane streaming rendering.
 *
 * Tokens arrive from the data lane (useChat) and are appended to the buffer.
 * The paint lane (requestAnimationFrame) reads characters from the buffer
 * at a smooth cadence, decoupling network burstiness from visual rendering.
 *
 * This is a ref-based structure — mutations do NOT trigger React re-renders.
 */

export interface TextBuffer {
  /** Append new text from the data lane. */
  push(text: string): void;
  /** Pull up to `maxChars` characters for rendering. Returns empty string when buffer is empty. */
  pull(maxChars: number): string;
  /** Number of characters waiting to be rendered. */
  pending(): number;
  /** Get all text that has been pushed (both rendered and pending). */
  fullText(): string;
  /** Reset the buffer. */
  clear(): void;
  /** Signal that the stream is complete — paint lane should flush immediately. */
  complete(): void;
  /** Check if the stream has been marked complete. */
  isComplete(): boolean;
}

export function createTextBuffer(): TextBuffer {
  let buffer = "";
  let readPos = 0;
  let done = false;

  return {
    push(text: string) {
      buffer += text;
    },

    pull(maxChars: number): string {
      if (readPos >= buffer.length) return "";
      const end = Math.min(readPos + maxChars, buffer.length);
      const chunk = buffer.slice(readPos, end);
      readPos = end;
      return chunk;
    },

    pending(): number {
      return buffer.length - readPos;
    },

    fullText(): string {
      return buffer;
    },

    clear() {
      buffer = "";
      readPos = 0;
      done = false;
    },

    complete() {
      done = true;
    },

    isComplete(): boolean {
      return done;
    },
  };
}

/**
 * Calculate how many characters to render per frame for smooth cadence.
 *
 * Adapts speed based on buffer depth:
 * - Large buffer (>200 chars): render faster to catch up (8-12 chars/frame)
 * - Medium buffer (50-200): normal speed (3-6 chars/frame)
 * - Small buffer (<50): slow down to avoid emptying too fast (1-2 chars/frame)
 *
 * At 60fps, 4 chars/frame ≈ 240 chars/sec ≈ ~60 words/sec (fast but smooth reading pace).
 */
export function charsPerFrame(pendingChars: number): number {
  if (pendingChars > 200) return 10;
  if (pendingChars > 100) return 6;
  if (pendingChars > 50) return 4;
  if (pendingChars > 20) return 2;
  return 1;
}
