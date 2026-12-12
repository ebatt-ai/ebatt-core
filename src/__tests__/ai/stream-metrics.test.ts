/**
 * EBATT-477 Sprint 4 — stream-metrics instrument repair.
 *
 * The load-bearing test here is "negative control": it proves the instrument
 * can go RED under the old (AI SDK v4 prefix) rule. A suite that only asserts
 * the new path passes cannot distinguish a working instrument from a
 * differently-broken one — which is exactly how ttftMs stayed ~0 and
 * toolCallCount stayed 0 for months.
 */
import { describe, expect, it } from "vitest";
import {
  classifyPartType,
  computeSummary,
  parseSseChunk,
  type ChunkKind,
  type ChunkMetric,
} from "@/lib/ai/stream-metrics";

/**
 * A v6 UI-message-stream transcript, one part per network chunk, in the shape a
 * Sonnet-5 thinking turn produces: reasoning first, then a tool round-trip, then
 * text. Offsets are synthetic and monotonic — no Date.now(), no randomness.
 */
const FIXTURE: ReadonlyArray<{ offsetMs: number; body: string }> = [
  { offsetMs: 5, body: '{"type":"start"}' },
  { offsetMs: 10, body: '{"type":"start-step"}' },
  { offsetMs: 20, body: '{"type":"reasoning-start","id":"r0"}' },
  { offsetMs: 300, body: '{"type":"reasoning-delta","id":"r0","delta":"considering"}' },
  {
    offsetMs: 900,
    body: '{"type":"tool-input-available","toolCallId":"t0","toolName":"calculateBatterySizing","input":{}}',
  },
  {
    offsetMs: 1500,
    body: '{"type":"tool-output-available","toolCallId":"t0","output":{"ok":true}}',
  },
  { offsetMs: 1600, body: '{"type":"text-start","id":"m0"}' },
  { offsetMs: 1650, body: '{"type":"text-delta","id":"m0","delta":"Hello"}' },
  { offsetMs: 1700, body: '{"type":"text-delta","id":"m0","delta":" world"}' },
  { offsetMs: 1800, body: '{"type":"finish"}' },
  { offsetMs: 1810, body: "[DONE]" },
];

/** Render one fixture entry as it appears on the wire. */
function wire(body: string): string {
  return `data: ${body}\n\n`;
}

/** Run the fixture through the production parser, as route.ts does. */
function metricsFromFixture(
  entries: ReadonlyArray<{ offsetMs: number; body: string }> = FIXTURE,
): ChunkMetric[] {
  const metrics: ChunkMetric[] = [];
  for (const entry of entries) {
    for (const frame of parseSseChunk(wire(entry.body))) {
      metrics.push({ offsetMs: entry.offsetMs, chars: frame.chars, type: frame.type });
    }
  }
  return metrics;
}

/**
 * The DELETED AI SDK v4 prefix classifier, reproduced verbatim so the fixture
 * can be run through it. Do not "fix" this — its brokenness is the assertion.
 */
function legacyClassify(chunk: string): ChunkKind {
  if (chunk.startsWith("0:")) return "text";
  if (chunk.startsWith("9:") || chunk.startsWith("b:")) return "tool-call";
  if (chunk.startsWith("a:") || chunk.startsWith("c:")) return "tool-result";
  return "other";
}

describe("classifyPartType", () => {
  it("maps ai@6 UI-stream discriminants to metric kinds", () => {
    expect(classifyPartType("text-delta")).toBe("text");
    expect(classifyPartType("reasoning-delta")).toBe("reasoning");
    expect(classifyPartType("tool-input-available")).toBe("tool-call");
    expect(classifyPartType("tool-output-available")).toBe("tool-result");
    expect(classifyPartType("tool-output-error")).toBe("tool-result");
    expect(classifyPartType("start")).toBe("other");
    expect(classifyPartType("finish")).toBe("other");
    expect(classifyPartType("some-future-part")).toBe("other");
  });
});

describe("parseSseChunk", () => {
  it("returns one frame per data line when frames coalesce into one chunk", () => {
    const coalesced =
      'data: {"type":"text-delta","id":"m0","delta":"a"}\n\n' +
      'data: {"type":"tool-input-available","toolCallId":"t1","input":{}}\n\n' +
      "data: [DONE]\n\n";

    const frames = parseSseChunk(coalesced);

    expect(frames.map((f) => f.type)).toEqual(["text", "tool-call"]);
    expect(frames.every((f) => f.chars > 0)).toBe(true);
  });

  it.each([
    ['truncated frame', 'data: {"type":"text-de'],
    ["plain non-SSE body", "streamed-ui"],
    ["empty chunk", ""],
  ])("is total for %s: yields a single other frame and never throws", (_label, input) => {
    let frames: ReturnType<typeof parseSseChunk> | undefined;
    expect(() => {
      frames = parseSseChunk(input);
    }).not.toThrow();
    expect(frames).toEqual([{ type: "other", chars: expect.any(Number) }]);
    expect(frames).toHaveLength(1);
  });
});

describe("computeSummary — falsifiability / negative control", () => {
  it("goes red under the legacy v4 prefix rule and green under the new parser", () => {
    // Legacy path: classify the whole network chunk by its v4 line prefix.
    const legacyMetrics: ChunkMetric[] = FIXTURE.map((entry) => {
      const text = wire(entry.body);
      return { offsetMs: entry.offsetMs, chars: text.length, type: legacyClassify(text) };
    });
    const legacyTtft = legacyMetrics[0].offsetMs;
    const legacy = computeSummary(legacyMetrics);

    // The old instrument: no frame is ever typed, so ttft collapses to the
    // first (envelope) chunk and no tool call is ever seen.
    expect(legacy).not.toBeNull();
    expect(legacyMetrics.every((m) => m.type === "other")).toBe(true);
    expect(legacyTtft).toBe(5);
    expect(legacy?.toolCallCount).toBe(0);

    // The repaired instrument on the SAME fixture.
    const summary = computeSummary(metricsFromFixture());
    expect(summary).not.toBeNull();
    expect(summary?.ttftMs).toBeGreaterThan(0);
    expect(summary?.ttftMs).toBeGreaterThan(legacyTtft);
    expect(summary?.toolCallCount).toBeGreaterThan(0);
  });
});

describe("computeSummary", () => {
  it("reports ttftMs as the first TEXT frame offset, past the reasoning frames", () => {
    const summary = computeSummary(metricsFromFixture());

    // First text-delta is at 1650ms; the stream's first chunk is at 5ms.
    expect(summary?.ttftMs).toBe(1650);
    expect(summary?.ttftMs).toBeGreaterThan(5);
  });

  it("reports ttftMs as null when the turn produced no text at all", () => {
    const noText = FIXTURE.filter((e) => !e.body.includes('"text-delta"'));
    const summary = computeSummary(metricsFromFixture(noText));

    expect(summary?.ttftMs).toBeNull();
    expect(summary?.totalChunks).toBeGreaterThan(0);
  });

  it("reports durationMs as the full span, not reduced by ttftMs", () => {
    const summary = computeSummary(metricsFromFixture());

    // last offset (1810, the [DONE] chunk) − first offset (5) = 1805.
    // Emphatically NOT 1810 − 1650 = 160, which would hide thinking time.
    expect(summary?.durationMs).toBe(1805);
    expect(summary?.durationMs).not.toBe(1810 - 1650);
  });

  it("counts every tool call including parallel ones, and measures tool time", () => {
    const parallel = [
      { offsetMs: 0, body: '{"type":"start"}' },
      { offsetMs: 100, body: '{"type":"tool-input-available","toolCallId":"t0","input":{}}' },
      { offsetMs: 110, body: '{"type":"tool-input-available","toolCallId":"t1","input":{}}' },
      { offsetMs: 700, body: '{"type":"tool-output-available","toolCallId":"t0","output":{}}' },
      { offsetMs: 750, body: '{"type":"text-delta","id":"m0","delta":"done"}' },
    ];
    const summary = computeSummary(metricsFromFixture(parallel));

    expect(summary?.toolCallCount).toBe(2);
    expect(summary?.toolTimeMs).toBe(600);

    // The single-call fixture round-trip is also measured (1500 − 900).
    expect(computeSummary(metricsFromFixture())?.toolTimeMs).toBe(600);
  });
});
