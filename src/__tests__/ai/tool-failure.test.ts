/**
 * EBATT-983 (#2404): the chat tools' failure helper. Provider text goes to the
 * Worker log with a failure code; the returned sentence is eBatt's own (#1125).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TOOL_DATA_FAILURE_SENTENCE,
  noteDataToolFailure,
  noteModelToolFailure,
} from "@/lib/ai/tool-failure";
import { failureSentence } from "@/lib/project-documents/extraction-failure";

/** The AI SDK's 401 shape: `statusCode` on an APICallError; read by shape, not class. */
function providerAuthError(): Error {
  return Object.assign(new Error("invalid x-api-key"), {
    statusCode: 401,
    requestBodyValues: { prompt: "secret prompt" },
  });
}

function parseLogLines(spy: { mock: { calls: unknown[][] } }): Array<Record<string, unknown>> {
  return spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("noteModelToolFailure", () => {
  it("returns provider_auth and logs only the error message for a 401", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const failure = noteModelToolFailure("assessDesignRisk", providerAuthError());

    expect(failure).toEqual({
      code: "provider_auth",
      sentence: failureSentence("provider_auth"),
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(parseLogLines(spy)[0]).toEqual({
      event: "ai_tool_error",
      tool: "assessDesignRisk",
      kind: "model",
      code: "provider_auth",
      detail: "invalid x-api-key",
    });
    const serialized = JSON.stringify(spy.mock.calls);
    expect(serialized).not.toContain("requestBodyValues");
    expect(serialized).not.toContain("secret prompt");
  });

  it("maps a RetryError's lastError status and a non-object throw", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(noteModelToolFailure("tool", { lastError: { statusCode: 429 } }).code).toBe(
      "provider_rate_limit",
    );
    expect(noteModelToolFailure("tool", "boom").code).toBe("unknown");
    expect(spy).toHaveBeenCalledTimes(2);
    expect(parseLogLines(spy)[1]).toEqual({
      event: "ai_tool_error",
      tool: "tool",
      kind: "model",
      code: "unknown",
      detail: "boom",
    });
  });
});

describe("noteDataToolFailure", () => {
  it("uses the A1 sentence for anything its catch covers", () => {
    expect(TOOL_DATA_FAILURE_SENTENCE).toBe(
      "eBatt could not complete this request because one of its own operations failed. The fault is on eBatt's side, not in your request.",
    );
  });

  it("returns the data sentence and logs data_operation for the same 401 object", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const sentence = noteDataToolFailure("generateQuoteRequest", providerAuthError());

    expect(sentence).toBe(TOOL_DATA_FAILURE_SENTENCE);
    expect(sentence).not.toContain("x-api-key");
    expect(parseLogLines(spy)[0]).toEqual({
      event: "ai_tool_error",
      tool: "generateQuoteRequest",
      kind: "data",
      code: "data_operation",
      detail: "invalid x-api-key",
    });
  });
});
