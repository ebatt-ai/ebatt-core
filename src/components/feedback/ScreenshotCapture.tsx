"use client";

/**
 * Screenshot capture button + preview.
 * Dynamically imports modern-screenshot on click (zero initial bundle cost).
 * Draws red rectangle annotation via canvas overlay.
 */
import { useState, useRef, useCallback, useEffect } from "react";

/** A3 (EBATT-723): the panel, its backdrop, and every element the survey marks private. */
const HIDDEN_SELECTOR = "[data-feedback-panel], [data-feedback-backdrop], [data-interview-private]";

function hiddenSurfaces(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(HIDDEN_SELECTOR));
}

interface ScreenshotCaptureProps {
  screenshot: string | null;
  onCapture: (base64: string) => void;
  onClear: () => void;
}

export default function ScreenshotCapture({
  screenshot,
  onCapture,
  onClear,
}: ScreenshotCaptureProps): React.ReactElement {
  const [isCapturing, setIsCapturing] = useState(false);
  const [isAnnotating, setIsAnnotating] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);

  const captureScreenshot = useCallback(async (): Promise<void> => {
    setIsCapturing(true);

    // Computed once, so the same elements are restored on both the success and the error path.
    const hidden = hiddenSurfaces();
    hidden.forEach((element) => { element.style.display = "none"; });
    try {
      // Small delay to let the panel hide
      await new Promise((r) => setTimeout(r, 100));

      const { domToPng } = await import("modern-screenshot");
      const dataUrl = await domToPng(document.documentElement, {
        scale: 1,
        quality: 0.8,
      });

      if (dataUrl) {
        onCapture(dataUrl);
      }
    } catch (error) {
      // A failed capture leaves the preview empty: nothing is reported to the user and `onCapture`
      // is not called (Claim ↔ Effect: no screenshot appears). `void` keeps the shipped swallow
      // without an empty catch block.
      void error;
    } finally {
      hidden.forEach((element) => { element.style.display = ""; });
      setIsCapturing(false);
    }
  }, [onCapture]);

  // Load image into canvas for annotation
  useEffect(() => {
    if (!isAnnotating || !screenshot || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const img = new Image();
    img.onload = (): void => {
      // Scale to fit preview (max 380px wide)
      const scale = Math.min(380 / img.width, 1);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      imageRef.current = img;
    };
    img.src = screenshot;
  }, [isAnnotating, screenshot]);

  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>): void => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    drawStartRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, []);

  const handleMouseUp = useCallback((e: React.MouseEvent<HTMLCanvasElement>): void => {
    const start = drawStartRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!start || !canvas || !ctx || !imageRef.current) return;

    const rect = canvas.getBoundingClientRect();
    const endX = e.clientX - rect.left;
    const endY = e.clientY - rect.top;

    // Draw red rectangle
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 3;
    ctx.strokeRect(start.x, start.y, endX - start.x, endY - start.y);

    drawStartRef.current = null;

    // Export annotated canvas as new screenshot
    const annotated = canvas.toDataURL("image/png");
    onCapture(annotated);
  }, [onCapture]);

  // Preview with screenshot
  if (screenshot && !isAnnotating) {
    return (
      <div className="mb-3">
        <label className="mb-1 block text-xs font-medium text-slate-400">Screenshot</label>
        <div className="relative rounded-lg border border-slate-700 bg-slate-800 p-2">
          <img
            src={screenshot}
            alt="Captured screenshot"
            className="w-full rounded"
          />
          <div className="mt-2 flex gap-2">
            <button
              onClick={() => setIsAnnotating(true)}
              className="flex-1 rounded border border-slate-600 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 transition-colors"
            >
              Annotate
            </button>
            <button
              onClick={captureScreenshot}
              className="flex-1 rounded border border-slate-600 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 transition-colors"
            >
              Retake
            </button>
            <button
              onClick={onClear}
              className="flex-1 rounded border border-red-500/30 px-2 py-1 text-xs text-red-400 hover:bg-red-500/10 transition-colors"
            >
              Remove
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Annotation canvas
  if (isAnnotating && screenshot) {
    return (
      <div className="mb-3">
        <label className="mb-1 block text-xs font-medium text-slate-400">
          Draw a rectangle to highlight the issue
        </label>
        <div className="rounded-lg border border-blue-500/30 bg-slate-800 p-2">
          <canvas
            ref={canvasRef}
            onMouseDown={handleMouseDown}
            onMouseUp={handleMouseUp}
            className="w-full cursor-crosshair rounded"
          />
          <button
            onClick={() => setIsAnnotating(false)}
            className="mt-2 w-full rounded border border-slate-600 px-2 py-1 text-xs text-slate-300 hover:bg-slate-700 transition-colors"
          >
            Done annotating
          </button>
        </div>
      </div>
    );
  }

  // Capture button
  return (
    <div className="mb-3">
      <button
        onClick={captureScreenshot}
        disabled={isCapturing}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-600 px-3 py-2.5 text-sm text-slate-400 transition-colors hover:border-slate-500 hover:text-slate-300 disabled:opacity-50"
      >
        {isCapturing ? (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-500 border-t-slate-300" />
            Capturing...
          </>
        ) : (
          <>
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            Capture Screenshot
          </>
        )}
      </button>
    </div>
  );
}
