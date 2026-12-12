/**
 * EBATT-777 Sprint 3 (A1, #1125): the chat route's UI-stream `onError`. A failed stream sends
 * eBatt's sentence for the provider's status plus the request id; the provider's text reaches only
 * the Worker log. Test 5 runs the REAL ai streamText/toUIMessageStreamResponse (no vi.mock("ai"))
 * so an SDK upgrade that stops handing `onError` an error with `statusCode` fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { APICallError, streamText } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { chatStreamErrorText } from "@/lib/ai/chat-stream-error";
import { failureSentence } from "@/lib/project-documents/extraction-failure";

const RID = "r-123";

describe("chatStreamErrorText (EBATT-777)", () => {
  let errorSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("should answer a 401 with the provider_auth sentence and the request id", () => {
    expect(chatStreamErrorText(RID)({ statusCode: 401 })).toBe(
      `${failureSentence("provider_auth")} Reference: r-123.`,
    );
  });

  it("should map each provider status, a RetryError's lastError and a status-less error to its sentence", () => {
    const onError = chatStreamErrorText(RID);
    expect(onError({ lastError: { statusCode: 529 } })).toBe(
      `${failureSentence("provider_unavailable")} Reference: r-123.`,
    );
    expect(onError({ statusCode: 429 })).toBe(`${failureSentence("provider_rate_limit")} Reference: r-123.`);
    expect(onError({ statusCode: 400 })).toBe(`${failureSentence("provider_rejected")} Reference: r-123.`);
    expect(onError(new Error("boom"))).toBe(`${failureSentence("unknown")} Reference: r-123.`);
  });

  it("should keep the provider's text out of the answer and log it once with the request id and code", () => {
    const text = chatStreamErrorText(RID)(Object.assign(new Error("invalid x-api-key"), { statusCode: 401 }));

    expect(text).not.toMatch(/x-api-key/i);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toEqual({
      event: "ai_chat_stream_error",
      requestId: "r-123",
      code: "provider_auth",
      detail: "invalid x-api-key",
    });
  });

  it("should log a non-Error value as its string and answer with the unknown sentence", () => {
    const text = chatStreamErrorText(RID)("plain string");

    expect(text).toBe(`${failureSentence("unknown")} Reference: r-123.`);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toMatchObject({
      code: "unknown",
      detail: "plain string",
    });
  });

  it("should put the sentence and the request id in the real SDK stream's single error frame", async () => {
    const model = new MockLanguageModelV3({
      doStream: async () => {
        throw new APICallError({
          message: "invalid x-api-key",
          url: "https://api.anthropic.com/v1/messages",
          requestBodyValues: {},
          statusCode: 401,
        });
      },
    });
    // streamText's own onError only keeps the SDK's default logger quiet.
    const result = streamText({ model, prompt: "x", onError: () => {} });

    const body = await result
      .toUIMessageStreamResponse({ onError: chatStreamErrorText("r-1"), redactToolErrors: false })
      .text();

    const frames = body
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice("data:".length).trim())
      .filter((data) => data !== "[DONE]")
      .map((data) => JSON.parse(data) as { type?: string; errorText?: string });
    const errors = frames.filter((frame) => frame.type === "error");

    expect(errors).toEqual([
      { type: "error", errorText: `${failureSentence("provider_auth")} Reference: r-1.` },
    ]);
    expect(body).not.toContain("x-api-key");
    expect(body).not.toContain("An error occurred.");
    // One failed stream, one ai_chat_stream_error line (streamText's own onError is silenced above).
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
