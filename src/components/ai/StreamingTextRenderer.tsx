"use client";

/**
 * Two-lane streaming text renderer.
 *
 * Paint lane: Uses requestAnimationFrame to render characters from a text buffer
 * at a smooth, adaptive cadence — decoupled from React's render cycle.
 *
 * During active streaming: renders plain text character-by-character with a cursor.
 * On stream complete: swaps to full parsed content (markdown/bold/etc).
 *
 * This eliminates the "burst" rendering caused by batched React state updates.
 */
import { useRef, useEffect, useCallback, useState } from "react";
import { createTextBuffer, charsPerFrame, type TextBuffer } from "@/lib/ai/text-buffer";

interface StreamingTextRendererProps {
  /** The full text content from the data lane (useChat message parts). Updated on each React render. */
  text: string;
  /** Whether this message is currently streaming. */
  isStreaming: boolean;
  /** Render function for the final (non-streaming) content with markdown. */
  renderFinal: (text: string) => React.ReactNode;
}

export default function StreamingTextRenderer({
  text,
  isStreaming,
  renderFinal,
}: StreamingTextRendererProps): React.ReactElement {
  const bufferRef = useRef<TextBuffer>(createTextBuffer());
  const displayRef = useRef<HTMLSpanElement>(null);
  const rafRef = useRef<number>(0);
  const prevTextLenRef = useRef<number>(0);
  const [showFinal, setShowFinal] = useState(false);

  // Push new text into the buffer when data lane updates
  useEffect(() => {
    const newChars = text.slice(prevTextLenRef.current);
    if (newChars.length > 0) {
      bufferRef.current.push(newChars);
      prevTextLenRef.current = text.length;
    }
  }, [text]);

  // Paint loop: pull characters from buffer and append to DOM
  const paintLoop = useCallback(() => {
    const buf = bufferRef.current;
    const el = displayRef.current;
    if (!el) {
      rafRef.current = requestAnimationFrame(paintLoop);
      return;
    }

    const pending = buf.pending();

    if (pending > 0) {
      const count = buf.isComplete() ? pending : charsPerFrame(pending);
      const chars = buf.pull(count);
      el.textContent = (el.textContent ?? "") + chars;
    }

    // If stream is done and buffer is empty, swap to final rendered content
    if (buf.isComplete() && pending === 0) {
      setShowFinal(true);
      return; // Stop the paint loop
    }

    rafRef.current = requestAnimationFrame(paintLoop);
  }, []);

  // Start/stop the paint loop based on streaming state
  useEffect(() => {
    if (isStreaming && !showFinal) {
      rafRef.current = requestAnimationFrame(paintLoop);
    }
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isStreaming, showFinal, paintLoop]);

  // When streaming ends, mark buffer complete and ensure paint loop runs to flush
  useEffect(() => {
    if (!isStreaming && prevTextLenRef.current > 0 && !showFinal) {
      bufferRef.current.complete();
      // Kick paint loop one more time to flush and trigger final swap
      rafRef.current = requestAnimationFrame(paintLoop);
    }
  }, [isStreaming, showFinal, paintLoop]);

  // Reset when a new message starts streaming
  useEffect(() => {
    if (isStreaming && prevTextLenRef.current === 0) {
      bufferRef.current.clear();
      setShowFinal(false);
      if (displayRef.current) displayRef.current.textContent = "";
    }
  }, [isStreaming]);

  if (showFinal) {
    return <>{renderFinal(text)}</>;
  }

  return (
    <span
      ref={displayRef}
      className="whitespace-pre-wrap"
      aria-live="polite"
      aria-atomic="false"
    >
      {/* Characters are appended via DOM manipulation in the paint loop */}
    </span>
  );
}
