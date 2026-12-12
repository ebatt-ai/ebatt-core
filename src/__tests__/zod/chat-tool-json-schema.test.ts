/**
 * EBATT-748 (a9g-deps D6): on zod 4 the AI SDK builds each tool's JSON schema with z.toJSONSchema
 * (@ai-sdk/provider-utils zod4Schema, io "input"), which throws on a type JSON Schema cannot express.
 * That throw would fail a chat turn on the worker, and no other test asks for every tool's schema.
 */
import { describe, expect, it, vi } from "vitest";
import { asSchema, type FlexibleSchema } from "ai";

vi.mock("server-only", () => ({}));

import { buildChatToolMap } from "@/__tests__/ai/tools/support/chat-tool-map";
import type { AIEnv } from "@/lib/ai/provider";

interface ProviderSchema {
  type?: unknown;
  properties?: Record<string, unknown>;
}

const TOOLS = buildChatToolMap({ DB: {} } as unknown as AIEnv, "user-748");
const NAMES = Object.keys(TOOLS).sort();

/** The keys of a ZodObject input schema, or null for any other schema kind. */
function shapeKeys(schema: unknown): string[] | null {
  const shape = (schema as { shape?: Record<string, unknown> }).shape;
  return shape && typeof shape === "object" ? Object.keys(shape).sort() : null;
}

describe("chat tool input schemas convert to JSON Schema (EBATT-748)", () => {
  it("should build a non-empty tool map", () => {
    expect(NAMES.length).toBeGreaterThan(0);
  });

  it.each(NAMES)("should convert %s to an object schema that names every field", async (name) => {
    const input = TOOLS[name].inputSchema;
    const json = (await asSchema(input as FlexibleSchema).jsonSchema) as ProviderSchema;
    expect(json.type).toBe("object");
    const keys = shapeKeys(input);
    if (keys !== null) expect(Object.keys(json.properties ?? {}).sort()).toEqual(keys);
  });
});
