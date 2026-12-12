/**
 * FPS/render-stats probe contract (EBATT-308 Sprint 1, spec §4.5).
 *
 * Pure constants, types, and summary math for the demand-loop-aware probe
 * mounted in `src/components/3d/canvas/FpsProbe.tsx`. Sprint 2's Playwright
 * runtime spec arms the probe via `?fpsProbe=1` and polls the window handle,
 * so the string constants below are load-bearing (unit-pinned).
 */

/** Arm the probe with `?fpsProbe=1` on the studio URL. */
export const FPS_PROBE_QUERY_PARAM = "fpsProbe";

export const FPS_PROBE_WINDOW_KEY = "__EBATT_FPS_PROBE__";

/** Frames discarded before sampling begins. */
export const FPS_WARMUP_FRAMES = 120;

/** Frames measured after warm-up. */
export const FPS_SAMPLE_FRAMES = 480;

/** Total frames one probe run must render before `status` flips to "done":
 *  warm-up + sample window. Playwright's probe waits are budgeted against
 *  this, and so is the throughput projection below. */
export const FPS_PROBE_TOTAL_FRAMES = FPS_WARMUP_FRAMES + FPS_SAMPLE_FRAMES;

/** Grep anchor for the throughput line in a CI job log. */
export const FPS_THROUGHPUT_MARKER = "[FPS_THROUGHPUT]";

export interface FpsProbeResult {
  /** 1000 / median(frame-time deltas), sample window only. */
  fpsMedian: number;
  frameTimeMedianMs: number;
  /** Frames actually sampled. */
  frameCount: number;
  /** gl.info.render.calls of a fully-rendered reference frame. */
  drawCalls: number;
  /** gl.info.render.triangles, same frame. */
  triangles: number;
}

export interface FpsProbeHandle {
  status: "armed" | "running" | "done";
  /** Playwright calls this once the scene is generated. */
  start(): void;
  result?: FpsProbeResult;
  /** Frames rendered since the current start(), published EVERY tick — the
   *  only progress signal readable while `status` is still "running".
   *  `result` is published solely at the 600-frame terminal condition, so a
   *  timing-out run yields nothing without this field (SPEC §2.5). */
  framesRendered: number;
  /** Unmasked WebGL renderer string, or "unknown" when the debug extension is
   *  unavailable. Settles the capability question by measurement (§2.8). */
  renderer: string;
}

export interface ProbeThroughput {
  /** Rendered frames per second over the observed window. */
  fps: number;
  /** Milliseconds a full FPS_PROBE_TOTAL_FRAMES run would need at `fps`. */
  projectedFullProbeMs: number;
}

/** Pure summary math over sampled frame times (empty/NaN-safe: never throws,
 *  never returns Infinity — degenerate input yields zeros). */
export function summarizeFrameTimes(frameTimesMs: number[]): {
  fpsMedian: number;
  frameTimeMedianMs: number;
} {
  const clean = frameTimesMs.filter((t) => Number.isFinite(t) && t > 0);
  if (clean.length === 0) return { fpsMedian: 0, frameTimeMedianMs: 0 };
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const frameTimeMedianMs =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { fpsMedian: 1000 / frameTimeMedianMs, frameTimeMedianMs };
}

/** Pure throughput math (empty/NaN/zero-safe: never throws, never returns
 *  Infinity — degenerate input yields zeros, as summarizeFrameTimes does). */
export function probeThroughput(
  framesRendered: number,
  elapsedMs: number,
): ProbeThroughput {
  if (
    !Number.isFinite(framesRendered) ||
    !Number.isFinite(elapsedMs) ||
    framesRendered <= 0 ||
    elapsedMs <= 0
  ) {
    return { fps: 0, projectedFullProbeMs: 0 };
  }
  const fps = (framesRendered * 1000) / elapsedMs;
  return {
    fps,
    projectedFullProbeMs: (FPS_PROBE_TOTAL_FRAMES / fps) * 1000,
  };
}

/** One machine-readable log line. Format is load-bearing (unit-pinned): a
 *  maintainer and P22 both grep FPS_THROUGHPUT_MARKER out of the job log. */
export function formatThroughputMarker(fields: {
  spec: string;
  probe: string;
  framesRendered: number;
  elapsedMs: number;
  renderer: string;
  outcome: "done" | "timeout";
}): string {
  const t = probeThroughput(fields.framesRendered, fields.elapsedMs);
  return (
    `${FPS_THROUGHPUT_MARKER} spec=${fields.spec} probe=${fields.probe} ` +
    `outcome=${fields.outcome} ` +
    `framesRendered=${fields.framesRendered}/${FPS_PROBE_TOTAL_FRAMES} ` +
    `elapsedMs=${Math.round(fields.elapsedMs)} ` +
    `fps=${t.fps.toFixed(3)} ` +
    `projectedFullProbeMs=${Math.round(t.projectedFullProbeMs)} ` +
    `renderer="${fields.renderer}"`
  );
}
