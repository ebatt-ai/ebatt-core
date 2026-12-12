"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";

import {
  FPS_PROBE_QUERY_PARAM,
  FPS_PROBE_WINDOW_KEY,
  FPS_SAMPLE_FRAMES,
  FPS_WARMUP_FRAMES,
  summarizeFrameTimes,
  type FpsProbeHandle,
  type FpsProbeResult,
} from "@/lib/3d/fps-probe";

/** Defensive: WEBGL_debug_renderer_info is optional and may be absent or
 *  blocked. Never throws — an unreadable renderer must not break the probe. */
function readRendererString(gl: {
  getContext(): WebGLRenderingContext;
}): string {
  try {
    const ctx = gl.getContext();
    const ext = ctx.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return "unknown";
    return String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "unknown");
  } catch {
    return "unknown";
  }
}

/**
 * Demand-loop-aware FPS/render-stats probe (EBATT-308 Sprint 1, spec §4.5).
 * Mounted unconditionally inside the Canvas; fully inert unless the page URL
 * carries `?fpsProbe=1`. While running it self-drives the demand frameloop
 * (World.tsx sets `frameloop: "demand"`) via `invalidate()` each tick and
 * restores normal demand behaviour when sampling completes.
 */
export default function FpsProbe(): null {
  const { gl, invalidate } = useThree();
  const handleRef = useRef<FpsProbeHandle | null>(null);
  const runningRef = useRef(false);
  const tickRef = useRef(0);
  const lastTsRef = useRef<number | null>(null);
  const samplesRef = useRef<number[]>([]);
  const statsRef = useRef({ drawCalls: 0, triangles: 0 });
  const autoResetTouchedRef = useRef(false);

  useEffect(() => {
    // Client-only arming — no SSR read of location.
    const armed =
      new URLSearchParams(window.location.search).get(FPS_PROBE_QUERY_PARAM) ===
      "1";
    if (!armed) return;

    const handle: FpsProbeHandle = {
      status: "armed",
      framesRendered: 0,
      renderer: readRendererString(gl),
      start(): void {
        if (runningRef.current) return;
        tickRef.current = 0;
        handle.framesRendered = 0;
        lastTsRef.current = null;
        samplesRef.current = [];
        statsRef.current = { drawCalls: 0, triangles: 0 };
        gl.info.autoReset = false;
        autoResetTouchedRef.current = true;
        // Mutated in place — Playwright polls this same object.
        handle.status = "running";
        runningRef.current = true;
        invalidate();
      },
    };
    handleRef.current = handle;
    const w = window as unknown as Record<string, FpsProbeHandle | undefined>;
    w[FPS_PROBE_WINDOW_KEY] = handle;

    return (): void => {
      delete w[FPS_PROBE_WINDOW_KEY];
      handleRef.current = null;
      runningRef.current = false;
      if (autoResetTouchedRef.current) {
        gl.info.autoReset = true;
        autoResetTouchedRef.current = false;
      }
    };
  }, [gl, invalidate]);

  useFrame((): void => {
    if (!runningRef.current) return;
    // Read-then-reset (verified against three 0.175.0 + fiber 9.5.0 sources:
    // with autoReset=false the renderer never resets info, and useFrame
    // subscribers run BEFORE gl.render()), so gl.info.render at tick start
    // still holds the PREVIOUS frame's completed stats. Resetting here — ahead
    // of this frame's shadow+scene passes — makes each read a whole-frame
    // count: deterministic on the static reference scene (Sprint 2's gate).
    const now = performance.now();
    const prev = lastTsRef.current;
    lastTsRef.current = now;
    tickRef.current += 1;
    // Mutated in place — Playwright polls this same object (the handle
    // published at FPS_PROBE_WINDOW_KEY). Published EVERY tick because
    // `result` is only assigned at the 600-frame terminal condition below, so
    // a run that times out would otherwise expose nothing (SPEC §2.5).
    const h = handleRef.current;
    if (h) h.framesRendered = tickRef.current;
    if (prev !== null && tickRef.current > FPS_WARMUP_FRAMES) {
      samplesRef.current.push(now - prev);
      statsRef.current = {
        drawCalls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
      };
    }
    gl.info.reset();

    if (samplesRef.current.length >= FPS_SAMPLE_FRAMES) {
      const summary = summarizeFrameTimes(samplesRef.current);
      const result: FpsProbeResult = {
        fpsMedian: summary.fpsMedian,
        frameTimeMedianMs: summary.frameTimeMedianMs,
        frameCount: samplesRef.current.length,
        drawCalls: statsRef.current.drawCalls,
        triangles: statsRef.current.triangles,
      };
      const handle = handleRef.current;
      if (handle) {
        handle.result = result;
        handle.status = "done";
      }
      gl.info.autoReset = true;
      autoResetTouchedRef.current = false;
      runningRef.current = false;
      return; // no invalidate() — scene returns to demand rendering
    }

    invalidate();
  });

  return null;
}
