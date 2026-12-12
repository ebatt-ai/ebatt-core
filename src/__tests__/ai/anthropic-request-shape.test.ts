/**
 * EBATT-745: the request body the REAL @ai-sdk/anthropic builds for this repo's three
 * call shapes, captured by a stub fetch (no key, no network). An SDK upgrade that moves
 * the cache breakpoint, the thinking/effort settings or the structured-output mode has
 * to fail here, not on the live edge (CI binds no ANTHROPIC_API_KEY).
 */
import { describe, expect, it } from "vitest";
import { generateObject, generateText } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { z } from "zod";
import { buildAnthropicOptions, buildCachedSystemBlocks } from "@/lib/ai/provider-options";
import { DEFAULT_MODEL, FAST_MODEL, UTILITY_MODEL } from "@/lib/ai/provider";

type Body = Record<string, unknown>;

/** Provider whose fetch records each request body and answers 400. */
function capturingProvider(bodies: Body[]): ReturnType<typeof createAnthropic> {
  const fetchStub: typeof fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Body);
    return new Response(
      JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "stub" } }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  };
  return createAnthropic({ apiKey: "ebatt-745-test-key", fetch: fetchStub });
}

/** Provider whose fetch records each request body and answers 200 with a minimal message. */
function okProvider(bodies: Body[], model: string): ReturnType<typeof createAnthropic> {
  const fetchStub: typeof fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Body);
    return new Response(
      JSON.stringify({
        type: "message",
        id: "msg_test",
        model,
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  return createAnthropic({ apiKey: "ebatt-745-test-key", fetch: fetchStub });
}

/** Every key name anywhere in a JSON value. */
function keysDeep(value: unknown, acc: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, acc));
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      acc.add(k);
      keysDeep(v, acc);
    }
  }
  return acc;
}

describe("Anthropic request shape at the installed provider (EBATT-745)", () => {
  it("should put the one cache breakpoint on system block 0 for DEFAULT_MODEL", async () => {
    const bodies: Body[] = [];
    const result = await generateText({
      model: okProvider(bodies, DEFAULT_MODEL)(DEFAULT_MODEL),
      system: buildCachedSystemBlocks("STATIC PREFIX", "volatile tail"),
      prompt: "hello",
      maxOutputTokens: 16000,
      maxRetries: 0,
      providerOptions: buildAnthropicOptions(DEFAULT_MODEL),
    });
    expect(bodies).toHaveLength(1);
    const body = bodies[0];
    const system = body.system as Array<Record<string, unknown>>;
    expect(system).toHaveLength(2);
    expect(system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(system[1]).not.toHaveProperty("cache_control");
    expect(body).not.toHaveProperty("cache_control");
    expect(body.model).toBe(DEFAULT_MODEL);
    expect(body.max_tokens).toBe(16000);
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect((body.output_config as Body | undefined)?.effort).toBe("medium");
    // @ai-sdk/anthropic@3.0.143 emits the option as a top-level body key AND adds
    // the server-side-fallback-2026-07-01 beta header itself (dist/index.mjs:4547,
    // :4743). The body key is the shape pinned here.
    expect(body.fallbacks).toBe("default");
    expect(body).not.toHaveProperty("temperature");
    expect(result.warnings).toEqual([]);
  });

  it("should send adaptive thinking at high effort for FAST_MODEL and no fallbacks", async () => {
    const bodies: Body[] = [];
    const result = await generateText({
      model: okProvider(bodies, FAST_MODEL)(FAST_MODEL),
      prompt: "hello",
      maxOutputTokens: 8000,
      maxRetries: 0,
      providerOptions: buildAnthropicOptions(FAST_MODEL),
    });
    expect(bodies).toHaveLength(1);
    const body = bodies[0];
    expect(body.model).toBe(FAST_MODEL);
    expect(body.max_tokens).toBe(8000);
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect((body.output_config as Body | undefined)?.effort).toBe("high");
    expect(body).not.toHaveProperty("fallbacks");
    expect(body).not.toHaveProperty("temperature");
    expect(result.warnings).toEqual([]);
  });

  it("should send generateObject as native json_schema output with constraints stripped and thinking disabled", async () => {
    const bodies: Body[] = [];
    await expect(
      generateObject({
        model: capturingProvider(bodies)(UTILITY_MODEL),
        schema: z.object({
          level: z.enum(["Low", "High"]),
          score: z.number().min(0).max(1),
          notes: z.array(z.string()).max(5),
        }),
        prompt: "x",
        maxOutputTokens: 1000,
        maxRetries: 0,
        providerOptions: { anthropic: { thinking: { type: "disabled" } } },
      }),
    ).rejects.toThrow();
    expect(bodies).toHaveLength(1);
    const body = bodies[0];
    expect(body.thinking).toEqual({ type: "disabled" });
    const format = (body.output_config as Body).format as Body;
    expect(format.type).toBe("json_schema");
    expect(body).not.toHaveProperty("tools");
    const keys = keysDeep(format.schema);
    expect(keys.has("minimum")).toBe(false);
    expect(keys.has("maximum")).toBe(false);
    expect(keys.has("maxItems")).toBe(false);
  });
});
