/**
 * Tests for AI provider factory and system prompts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("AI Provider", () => {
  let createProvider: typeof import("@/lib/ai/provider").createProvider;
  let getAIEnv: typeof import("@/lib/ai/provider").getAIEnv;
  let DEFAULT_MODEL: string;
  let FAST_MODEL: string;
  let UTILITY_MODEL: string;
  let INTERVIEWER_MODEL: string;

  beforeEach(async () => {
    vi.resetModules();
    const mod = await import("@/lib/ai/provider");
    createProvider = mod.createProvider;
    getAIEnv = mod.getAIEnv;
    DEFAULT_MODEL = mod.DEFAULT_MODEL;
    FAST_MODEL = mod.FAST_MODEL;
    UTILITY_MODEL = mod.UTILITY_MODEL;
    INTERVIEWER_MODEL = mod.INTERVIEWER_MODEL;
  });

  afterEach(() => {
    // Clean up globalThis mock
    delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
  });

  it("should export valid model IDs", () => {
    expect(DEFAULT_MODEL).toMatch(/^claude-/);
    expect(FAST_MODEL).toMatch(/^claude-/);
    expect(DEFAULT_MODEL).not.toBe(FAST_MODEL);
  });

  it("should export DEFAULT_MODEL as claude-opus-5-5 (EBATT-949)", () => {
    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
  });

  it("should export FAST_MODEL as claude-haiku-5-5 (EBATT-949)", () => {
    expect(FAST_MODEL).toBe("claude-haiku-5-5");
  });

  it("should export UTILITY_MODEL for server-side tool calls (EBATT-477)", () => {
    expect(UTILITY_MODEL).toBe("claude-sonnet-5");
  });

  it("should keep INTERVIEWER_MODEL on its own sonnet baseline (EBATT-949)", () => {
    expect(INTERVIEWER_MODEL).toBe("claude-sonnet-5");
  });

  // EBATT-477 Sprint 1: datasheet-tools.ts is deliberately EXCLUDED — it is a
  // Sprint 2 file and still holds the old literal by design. Sprint 2's
  // src/-wide census guard supersedes this narrow check.
  it("should leave no claude-* literal in the four Sprint 1 tool modules (EBATT-477)", () => {
    const files = [
      "risk-tools.ts",
      "clarifying-tools.ts",
      "project-tools.ts",
      "recommendation-tools.ts",
    ];
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), "src/lib/ai/tools", f), "utf8");
      expect(src, `${f} still contains a bare model-id literal`).not.toMatch(
        /["'`]claude-[a-z0-9.-]+["'`]/,
      );
    }
  });

  it("should create a provider function from an API key", () => {
    const provider = createProvider("test-key-123");
    expect(typeof provider).toBe("function");
  });

  it("should return null when cloudflare context is missing", () => {
    const env = getAIEnv();
    expect(env).toBeNull();
  });

  it("should return null when API key is missing from context", () => {
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
      env: { DB: {} },
    };
    const env = getAIEnv();
    expect(env).toBeNull();
  });

  it("should return null when DB is missing from context", () => {
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
      env: { ANTHROPIC_API_KEY: "sk-ant-test" },
    };
    const env = getAIEnv();
    expect(env).toBeNull();
  });

  it("should return AIEnv when both API key and DB are present", () => {
    const mockDB = { prepare: vi.fn() };
    (globalThis as any)[Symbol.for("__cloudflare-context__")] = {
      env: { ANTHROPIC_API_KEY: "sk-ant-test", DB: mockDB },
    };
    const env = getAIEnv();
    expect(env).not.toBeNull();
    expect(env!.ANTHROPIC_API_KEY).toBe("sk-ant-test");
    expect(env!.DB).toBe(mockDB);
  });
});

describe("System Prompts", () => {
  it("should export a non-empty battery assistant prompt", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("@/lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT.length).toBeGreaterThan(100);
  });

  it("should instruct the model to only recommend from the database", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("@/lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Only recommend batteries from the database");
  });

  it("should instruct the model to use tools", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("@/lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Use tools for data");
  });

  it("should reference IEEE 485 standard", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("@/lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("IEEE 485");
  });

  it("should reference EN 50272-2 standard", async () => {
    const { BATTERY_ASSISTANT_PROMPT } = await import("@/lib/ai/system-prompts");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("EN 50272-2");
  });
});
