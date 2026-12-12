import { describe, it, expect } from "vitest";

import {
  FPS_PROBE_QUERY_PARAM,
  FPS_PROBE_TOTAL_FRAMES,
  FPS_PROBE_WINDOW_KEY,
  FPS_SAMPLE_FRAMES,
  FPS_THROUGHPUT_MARKER,
  FPS_WARMUP_FRAMES,
  formatThroughputMarker,
  probeThroughput,
  summarizeFrameTimes,
} from "../fps-probe";

describe("summarizeFrameTimes", () => {
  it("should return the exact middle element for odd counts and the mean of the two middles for even counts", () => {
    expect(summarizeFrameTimes([10, 30, 20]).frameTimeMedianMs).toBe(20);
    expect(summarizeFrameTimes([10, 40, 20, 30]).frameTimeMedianMs).toBe(25);
  });

  it("should derive fpsMedian as 1000 / frameTimeMedianMs for a known series", () => {
    const series = Array.from({ length: 100 }, () => 16.6);
    const summary = summarizeFrameTimes(series);
    expect(summary.frameTimeMedianMs).toBeCloseTo(16.6, 6);
    expect(summary.fpsMedian).toBeCloseTo(1000 / 16.6, 6);
    expect(summary.fpsMedian).toBeCloseTo(60.24, 2);
  });

  it("should return zeros without throwing for empty and all-NaN/non-positive input", () => {
    expect(summarizeFrameTimes([])).toEqual({
      fpsMedian: 0,
      frameTimeMedianMs: 0,
    });
    const degenerate = summarizeFrameTimes([NaN, -5, 0, Infinity, -Infinity]);
    expect(degenerate).toEqual({ fpsMedian: 0, frameTimeMedianMs: 0 });
    expect(Number.isFinite(degenerate.fpsMedian)).toBe(true);
  });

  it("should keep the median unchanged when a single 500ms outlier lands in 479 x 16ms samples", () => {
    const samples = Array.from({ length: 479 }, () => 16);
    samples.push(500);
    const summary = summarizeFrameTimes(samples);
    expect(summary.frameTimeMedianMs).toBe(16);
    expect(summary.fpsMedian).toBe(1000 / 16);
  });
});

describe("probe constants (tripwire for the Sprint 2 Playwright spec)", () => {
  it("should export the pinned warmup/sample/query-param/window-key values", () => {
    expect(FPS_WARMUP_FRAMES).toBe(120);
    expect(FPS_SAMPLE_FRAMES).toBe(480);
    expect(FPS_PROBE_QUERY_PARAM).toBe("fpsProbe");
    expect(FPS_PROBE_WINDOW_KEY).toBe("__EBATT_FPS_PROBE__");
  });
});

describe("throughput instrumentation (EBATT-372 Sprint 1)", () => {
  it("should compute 3 fps and a 200s projected full probe for 300 frames in 100s", () => {
    const t = probeThroughput(300, 100_000);
    expect(t.fps).toBe(3);
    expect(t.projectedFullProbeMs).toBe(200_000);
  });

  it("should return zeros without throwing for degenerate frame/elapsed input", () => {
    const degenerate: Array<[number, number]> = [
      [0, 1000],
      [300, 0],
      [NaN, 1000],
      [300, NaN],
      [-5, 1000],
    ];
    for (const [frames, elapsed] of degenerate) {
      const t = probeThroughput(frames, elapsed);
      expect(t).toEqual({ fps: 0, projectedFullProbeMs: 0 });
      expect(Number.isFinite(t.fps)).toBe(true);
      expect(Number.isFinite(t.projectedFullProbeMs)).toBe(true);
    }
  });

  it("should pin FPS_PROBE_TOTAL_FRAMES to the sum of its summands, not a literal", () => {
    expect(FPS_PROBE_TOTAL_FRAMES).toBe(600);
    expect(FPS_PROBE_TOTAL_FRAMES).toBe(FPS_WARMUP_FRAMES + FPS_SAMPLE_FRAMES);
  });

  it("should emit the pinned marker line format for a known timing-out input", () => {
    const line = formatThroughputMarker({
      spec: "detail-meshes",
      probe: "probe-1",
      framesRendered: 300,
      elapsedMs: 100_000,
      renderer: "SwiftShader",
      outcome: "timeout",
    });
    expect(line.startsWith(FPS_THROUGHPUT_MARKER)).toBe(true);
    expect(line).toContain("framesRendered=300/600");
    expect(line).toContain("fps=3.000");
    expect(line).toContain("outcome=timeout");
    expect(line).toContain('renderer="SwiftShader"');
  });

  it("should emit fps=0.000 and projectedFullProbeMs=0 rather than NaN/Infinity for zero frames", () => {
    const line = formatThroughputMarker({
      spec: "fps-baseline",
      probe: "engineering",
      framesRendered: 0,
      elapsedMs: 180_000,
      renderer: "unknown",
      outcome: "timeout",
    });
    expect(line).toContain("fps=0.000");
    expect(line).toContain("projectedFullProbeMs=0");
    expect(line).not.toContain("NaN");
    expect(line).not.toContain("Infinity");
  });
});
