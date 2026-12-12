/**
 * Unit tests for the assistant-feedback manufacturer snapshot extractor
 * (EBATT-479 §4.4, Sprint 2).
 *
 * Pins:
 *
 * - All three recommendation tools' shapes yield their manufacturer names, at
 *   whatever depth they nest them.
 * - Output is identical under both candidate AI SDK `toolResults` wrappers, so
 *   the walker is correct without knowing the wrapper.
 * - Dedupe is case-insensitive, first-seen casing wins, insertion order holds,
 *   names are trimmed.
 * - The function is TOTAL: unparseable blobs, non-string values and
 *   pathological blobs are skipped or bounded, never thrown on.
 * - Two deliberate behaviours the plan §3 verified in the tree: excluded-battery
 *   manufacturers ARE collected, and an object-valued `manufacturer` contributes
 *   nothing (no "[object Object]" coercion).
 *
 * Every fixture is a literal JSON string modelled on a shape verified in the
 * tree. No Atlas or battery code path is invoked (§7 offline-only).
 */

import { describe, expect, it } from "vitest";

import { extractSurfacedManufacturers } from "@/lib/ai/surfaced-manufacturers";

/** `recommendBatteries` output shape — tools/battery-tools.ts:497,505-519. */
const RECOMMEND_BATTERIES = {
  recommendation: { battery: { manufacturer: "EnerSys", modelName: "12HX505" } },
  alternatives: [
    { battery: { manufacturer: "Saft", modelName: "SPL" } },
    { battery: { manufacturer: "Exide", modelName: "GNB" } },
  ],
};

describe("extractSurfacedManufacturers", () => {
  it("collects recommendations[].manufacturerName from the Atlas shape", () => {
    const blob = JSON.stringify({
      recommendations: [
        { manufacturerId: "m1", manufacturerName: "HOPPECKE" },
        { manufacturerId: "m2", manufacturerName: "Narada" },
      ],
    });
    expect(extractSurfacedManufacturers([blob])).toEqual(["HOPPECKE", "Narada"]);
  });

  it("skips null, empty and whitespace-only manufacturer values", () => {
    const blob = JSON.stringify({
      recommendations: [
        { manufacturer: "EnerSys" },
        { manufacturer: null },
        { manufacturer: "" },
        { manufacturer: "   " },
        { manufacturer: "Saft" },
      ],
    });
    expect(extractSurfacedManufacturers([blob])).toEqual(["EnerSys", "Saft"]);
  });

  it("collects the recommendation and every alternative from recommendBatteries", () => {
    const result = extractSurfacedManufacturers([
      JSON.stringify(RECOMMEND_BATTERIES),
    ]);
    expect(result).toEqual(["EnerSys", "Saft", "Exide"]);
  });

  it("produces identical output under both candidate SDK result wrappers", () => {
    const wrappers = [
      { toolCallId: "call_1", result: RECOMMEND_BATTERIES },
      {
        type: "tool-result",
        toolCallId: "call_1",
        toolName: "recommendBatteries",
        output: RECOMMEND_BATTERIES,
      },
    ];
    for (const wrapper of wrappers) {
      expect(extractSurfacedManufacturers([JSON.stringify(wrapper)])).toEqual([
        "EnerSys",
        "Saft",
        "Exide",
      ]);
    }
  });

  it("dedupes case-insensitively, keeps first-seen casing, trims, holds order", () => {
    const blobs = ["EnerSys", "  ENERSYS  ", "Saft"].map((manufacturer) =>
      JSON.stringify({ manufacturer }),
    );
    expect(extractSurfacedManufacturers(blobs)).toEqual(["EnerSys", "Saft"]);
  });

  it("skips an unparseable blob and still collects from its valid siblings", () => {
    const result = extractSurfacedManufacturers([
      "not json",
      JSON.stringify({ manufacturer: "EnerSys" }),
      "{unterminated",
    ]);
    expect(result).toEqual(["EnerSys"]);
  });

  it("truncates at MAX_MANUFACTURERS and terminates on pathological blobs", () => {
    const many = JSON.stringify({
      recommendations: Array.from({ length: 30 }, (_, i) => ({
        manufacturer: `Maker ${i}`,
      })),
    });
    const capped = extractSurfacedManufacturers([many]);
    expect(capped).toHaveLength(25);
    expect(capped[0]).toBe("Maker 0");
    expect(capped[24]).toBe("Maker 24");

    // Deeper than MAX_DEPTH: terminates, does not throw, does not reach the name.
    let deep: Record<string, unknown> = { manufacturer: "TooDeep" };
    for (let i = 0; i < 20; i++) deep = { nested: deep };
    expect(() =>
      extractSurfacedManufacturers([JSON.stringify(deep)]),
    ).not.toThrow();
    expect(extractSurfacedManufacturers([JSON.stringify(deep)])).toEqual([]);

    // Wider than MAX_NODES: terminates, does not throw.
    const wide = JSON.stringify({ items: Array.from({ length: 6000 }, () => ({})) });
    expect(() => extractSurfacedManufacturers([wide])).not.toThrow();
  });

  it("returns [] for no blobs and for a blob with no manufacturer key", () => {
    expect(extractSurfacedManufacturers([])).toEqual([]);
    expect(
      extractSurfacedManufacturers([JSON.stringify({ summary: "no makers here" })]),
    ).toEqual([]);
  });

  it("collects excluded.sample[].manufacturer too (deliberate over-collection)", () => {
    // battery-tools.ts:63-69, :513 — the snapshot records what the turn
    // SURFACED, including batteries the engine rejected. Pinned so a future
    // "optimisation" that drops it is a visible test change, not a silent one.
    const blob = JSON.stringify({
      ...RECOMMEND_BATTERIES,
      excluded: {
        sample: [{ manufacturer: "Trojan", modelName: "L16", cause: "capacity" }],
      },
    });
    expect(extractSurfacedManufacturers([blob])).toContain("Trojan");
  });

  it("never coerces an object-valued manufacturer key", () => {
    // user-battery-tools.ts:212 returns `manufacturer: { name, country?, … }`.
    // A String()/template path would write the literal "[object Object]" into a
    // user-visible eval column. The nested `.name` is intentionally not reached.
    const result = extractSurfacedManufacturers([
      JSON.stringify({ manufacturer: { name: "EnerSys", country: "US" } }),
    ]);
    expect(result).not.toContain("[object Object]");
    expect(result).not.toContain("EnerSys");
    expect(result).toEqual([]);
  });
});
