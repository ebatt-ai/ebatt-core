// EBATT-926 Sprint 4 — the persisted-id channel and the stop-path strip (SPEC §4.7).
import { describe, expect, it } from "vitest";
import {
  readServerMessageId,
  withoutServerMessageId,
} from "@/lib/ai/assistant-message-metadata";

const ID = "srv-msg-1";

function assistant(metadata?: unknown): {
  role: string;
  metadata?: unknown;
} {
  return metadata === undefined
    ? { role: "assistant" }
    : { role: "assistant", metadata };
}

describe("withoutServerMessageId (SPEC §4.7)", () => {
  it("removes only serverMessageId and preserves sibling metadata keys", () => {
    const message = assistant({ serverMessageId: ID, modelId: "m-1", keep: true });
    const stripped = withoutServerMessageId(message);

    expect(stripped).not.toBe(message);
    expect(stripped.metadata).toEqual({ modelId: "m-1", keep: true });
    expect(readServerMessageId(stripped)).toBeNull();
  });

  it("returns the input by identity when metadata is absent", () => {
    const message = assistant();
    expect(withoutServerMessageId(message)).toBe(message);
  });

  it("returns the input by identity when metadata is not an object", () => {
    const text = assistant("not-an-object");
    expect(withoutServerMessageId(text)).toBe(text);

    const nulled = assistant(null);
    expect(withoutServerMessageId(nulled)).toBe(nulled);

    const arrayed = { role: "assistant", metadata: [ID] };
    expect(withoutServerMessageId(arrayed)).toBe(arrayed);
  });

  it("returns the input by identity when metadata carries no id", () => {
    const message = assistant({ modelId: "m-1" });
    expect(withoutServerMessageId(message)).toBe(message);
  });
});
