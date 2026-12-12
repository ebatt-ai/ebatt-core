/**
 * EBATT-949 Sprint 3 review fix — the leg-B tail parser must read wrangler's
 * actual `tail --format json` output.
 *
 * Wrangler 4.159.0 writes each tail event with `JSON.stringify(data, null, 4)`
 * (node_modules/wrangler/wrangler-dist/cli.js:70946-70947 via `logger.json`), so
 * events are pretty-printed across many lines and concatenated, not one JSON
 * object per line. The old per-line parser returned zero events against that
 * output, so RA-5000e/f could never pass in production (review F1). These cases
 * feed the same pretty sample and prove the usage line and an AI SDK Warning are
 * both found, plus compact and concatenated forms and braces inside strings.
 */
import { describe, expect, it } from "vitest";

import { parseTailEvents } from "../../../scripts/lib/tail-events";

const REQUEST_ID = "req-ebatt-949";
const USAGE_LINE = JSON.stringify({
  event: "ai_chat_usage",
  requestId: REQUEST_ID,
  model: "claude-opus-5-5",
  responseModelId: "claude-opus-5-5",
  // Braces inside a JSON string must not break the brace-depth scan.
  note: "{not a real object}",
});
const WARNING_LINE = "AI SDK Warning (anthropic / claude-opus-5-5): fallbacks is not supported.";

/** One wrangler tail event carrying both the usage line and the SDK warning. */
const EVENT = {
  outcome: "ok",
  eventTimestamp: 1765370000000,
  logs: [
    { message: [USAGE_LINE], level: "log", timestamp: 1765370000000 },
    { message: [WARNING_LINE], level: "warn", timestamp: 1765370000001 },
  ],
};

function usageFrom(events: string[][]): Record<string, unknown> | undefined {
  for (const messages of events) {
    for (const message of messages) {
      try {
        const parsed = JSON.parse(message) as Record<string, unknown>;
        if (parsed.event === "ai_chat_usage" && parsed.requestId === REQUEST_ID) return parsed;
      } catch {
        // not a JSON log line
      }
    }
  }
  return undefined;
}

describe("parseTailEvents (EBATT-949 leg B)", () => {
  it("parses a pretty-printed event and finds the usage line and the AI SDK warning", () => {
    const events = parseTailEvents(JSON.stringify(EVENT, null, 4));

    expect(events).toHaveLength(1);
    const usage = usageFrom(events);
    expect(usage?.model).toBe("claude-opus-5-5");
    expect(usage?.responseModelId).toBe("claude-opus-5-5");
    expect(events[0].some((message) => message.includes("AI SDK Warning ("))).toBe(true);
  });

  it("parses a compact one-line event the same way", () => {
    const events = parseTailEvents(JSON.stringify(EVENT));

    expect(events).toHaveLength(1);
    expect(usageFrom(events)?.requestId).toBe(REQUEST_ID);
    expect(events[0]).toContain(WARNING_LINE);
  });

  it("parses concatenated pretty events (no separator) as separate events", () => {
    const second = { outcome: "ok", logs: [{ message: ['{"event":"other"}'] }] };
    const raw = `${JSON.stringify(EVENT, null, 4)}\n${JSON.stringify(second, null, 4)}\n`;

    const events = parseTailEvents(raw);
    expect(events).toHaveLength(2);
    expect(usageFrom(events)?.requestId).toBe(REQUEST_ID);
    expect(events[1]).toContain('{"event":"other"}');
  });

  it("skips non-JSON stderr text and events without logs[]", () => {
    const raw =
      "Connected to worker.\n" +
      `${JSON.stringify({ outcome: "ok" }, null, 2)}\n` +
      `${JSON.stringify(EVENT, null, 2)}\n`;

    const events = parseTailEvents(raw);
    expect(events).toHaveLength(1);
    expect(usageFrom(events)?.requestId).toBe(REQUEST_ID);
  });
});
