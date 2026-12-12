/**
 * EBATT-789 (PRD A3): the pure unanswered-turn helpers shared by the chat route, both Assistants
 * and the §8.A probe.
 */
import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";
import {
  UNANSWERED_TURN_TEXT,
  endsOnUnansweredTurn,
  isUnansweredRehydratedTail,
  repeatsStoredTail,
} from "@/lib/ai/unanswered-turn";

const TEXT = "Size a 48 V bank";
const userMsg = (text: string): ModelMessage => ({ role: "user", content: [{ type: "text", text }] });
const row = (role: "user" | "assistant" | "tool", content: unknown) => ({
  role,
  content_json: JSON.stringify(content),
});

describe("UNANSWERED_TURN_TEXT (EBATT-789)", () => {
  it("should read as the saved-reply sentence", () => {
    expect(UNANSWERED_TURN_TEXT).toBe("No reply was saved for this message.");
  });
});

describe("endsOnUnansweredTurn (EBATT-789)", () => {
  it("should be false for an empty conversation", () => {
    expect(endsOnUnansweredTurn([])).toBe(false);
  });

  it("should be true when the only message is the user's", () => {
    expect(endsOnUnansweredTurn([{ role: "user" }])).toBe(true);
  });

  it("should be false when the assistant answered last", () => {
    expect(endsOnUnansweredTurn([{ role: "user" }, { role: "assistant" }])).toBe(false);
  });

  it("should be true when a user turn follows the assistant's", () => {
    expect(endsOnUnansweredTurn([{ role: "assistant" }, { role: "user" }])).toBe(true);
    expect(endsOnUnansweredTurn([{ role: "user" }, { role: "assistant" }, { role: "user" }])).toBe(true);
  });
});

describe("isUnansweredRehydratedTail (EBATT-789)", () => {
  const u1 = { id: "u1", role: "user" };
  const a1 = { id: "a1", role: "assistant" };

  it("should be true for a rehydrated trailing user turn while ready", () => {
    expect(isUnansweredRehydratedTail([u1], "ready", ["u1"])).toBe(true);
  });

  it("should be false while a turn is in flight or after an error", () => {
    for (const status of ["submitted", "streaming", "error"]) {
      expect(isUnansweredRehydratedTail([u1], status, ["u1"])).toBe(false);
    }
  });

  it("should be false for a live trailing user turn that is not from the stored thread", () => {
    expect(isUnansweredRehydratedTail([u1], "ready", [])).toBe(false);
  });

  it("should be false when the stored thread ends on the assistant", () => {
    expect(isUnansweredRehydratedTail([u1, a1], "ready", ["u1", "a1"])).toBe(false);
  });

  it("should be false for an empty conversation", () => {
    expect(isUnansweredRehydratedTail([], "ready", [])).toBe(false);
  });
});

describe("repeatsStoredTail (EBATT-789)", () => {
  const stored = row("user", [{ type: "text", text: TEXT }]);

  it("should be true when the message resends the stored user tail", () => {
    expect(repeatsStoredTail([stored], userMsg(TEXT))).toBe(true);
  });

  it("should be false when the message holds a different text", () => {
    expect(repeatsStoredTail([stored], userMsg("Size a 24 V bank"))).toBe(false);
  });

  it("should be false when the stored tail is the assistant's or a tool row", () => {
    expect(repeatsStoredTail([row("assistant", [{ type: "text", text: TEXT }])], userMsg(TEXT))).toBe(false);
    expect(repeatsStoredTail([row("tool", [{ type: "text", text: TEXT }])], userMsg(TEXT))).toBe(false);
  });

  it("should be false when nothing is stored", () => {
    expect(repeatsStoredTail([], userMsg(TEXT))).toBe(false);
  });

  it("should be false when the message is the assistant's with matching content", () => {
    const message: ModelMessage = { role: "assistant", content: [{ type: "text", text: TEXT }] };
    expect(repeatsStoredTail([stored], message)).toBe(false);
  });

  it("should be true for the CoreMessage string shape", () => {
    expect(repeatsStoredTail([{ role: "user", content_json: '"hi"' }], { role: "user", content: "hi" })).toBe(true);
  });

  it("should compare only the last stored row", () => {
    const earlier = row("assistant", [{ type: "text", text: "Done." }]);
    expect(repeatsStoredTail([stored, earlier], userMsg(TEXT))).toBe(false);
    expect(repeatsStoredTail([earlier, stored], userMsg(TEXT))).toBe(true);
  });
});
