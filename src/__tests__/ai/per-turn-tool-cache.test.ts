/**
 * BUG-FIX-126 — wrapToolsWithPerTurnCache.
 * Verifies dedup of identical (name, input) tuples within a single wrapper
 * instance, isolation across wrapper instances, and key-order stability.
 */
import { describe, it, expect, vi } from "vitest";
import { wrapToolsWithPerTurnCache } from "@/lib/ai/per-turn-tool-cache";

function makeTool(impl: (input: unknown, ctx: unknown) => Promise<unknown>) {
  return { execute: vi.fn(impl) };
}

const ctx = { toolCallId: "x", messages: [], abortSignal: undefined } as unknown;

describe("wrapToolsWithPerTurnCache", () => {
  it("second call with identical params returns cached value without invoking inner execute", async () => {
    const inner = vi.fn(async (input: unknown, _ctx: unknown) => ({ ok: true, input }));
    const tools = { searchLocalVendorProducts: { execute: inner } };
    const wrapped = wrapToolsWithPerTurnCache(tools, ["searchLocalVendorProducts"]);
    const params = { countryCode: "NZ", regionCode: "NZ-AUK" };
    const first = await wrapped.searchLocalVendorProducts.execute!(params, ctx);
    const second = await wrapped.searchLocalVendorProducts.execute!(params, ctx);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it("different params on the second call invoke the inner execute a second time", async () => {
    const inner = vi.fn(async (input: unknown, _ctx: unknown) => ({ ok: true, input }));
    const tools = { getInstallerAvailability: { execute: inner } };
    const wrapped = wrapToolsWithPerTurnCache(tools, ["getInstallerAvailability"]);
    await wrapped.getInstallerAvailability.execute!({ countryCode: "NZ" }, ctx);
    await wrapped.getInstallerAvailability.execute!(
      { countryCode: "NZ", regionCode: "NZ-AUK" },
      ctx,
    );
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it("tools NOT in the allowlist are returned by reference unchanged", async () => {
    const allowed = makeTool(async () => ({ a: 1 }));
    const skipped = makeTool(async () => ({ b: 2 }));
    const tools = { allowed, skipped };
    const wrapped = wrapToolsWithPerTurnCache(tools, ["allowed"]);
    expect(wrapped.skipped).toBe(skipped);
    expect(wrapped.skipped.execute).toBe(skipped.execute);
    expect(wrapped.allowed).not.toBe(allowed);
    expect(wrapped.allowed.execute).not.toBe(allowed.execute);
  });

  it("two separate calls to wrapToolsWithPerTurnCache produce independent caches", async () => {
    const inner = vi.fn(async (input: unknown, _ctx: unknown) => ({ ok: true, input }));
    const tools = { searchLocalVendorProducts: { execute: inner } };
    const wrappedA = wrapToolsWithPerTurnCache(tools, ["searchLocalVendorProducts"]);
    const wrappedB = wrapToolsWithPerTurnCache(tools, ["searchLocalVendorProducts"]);
    const params = { countryCode: "NZ" };
    await wrappedA.searchLocalVendorProducts.execute!(params, ctx);
    await wrappedB.searchLocalVendorProducts.execute!(params, ctx);
    expect(inner).toHaveBeenCalledTimes(2);
  });

  it("input key order does not affect cache hit", async () => {
    const inner = vi.fn(async (input: unknown, _ctx: unknown) => ({ ok: true, input }));
    const tools = { searchLocalVendorProducts: { execute: inner } };
    const wrapped = wrapToolsWithPerTurnCache(tools, ["searchLocalVendorProducts"]);
    await wrapped.searchLocalVendorProducts.execute!(
      { countryCode: "NZ", regionCode: "NZ-AUK" },
      ctx,
    );
    await wrapped.searchLocalVendorProducts.execute!(
      { regionCode: "NZ-AUK", countryCode: "NZ" },
      ctx,
    );
    expect(inner).toHaveBeenCalledTimes(1);
  });
});
