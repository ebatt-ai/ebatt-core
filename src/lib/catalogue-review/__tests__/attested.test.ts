/**
 * EBATT-711 Sprint 3 (spec Sprint 3 case 1, amendment A8; plan §32 Phase 4): the canonical attested
 * JSON and its SHA-256.
 *
 * Pure — no database. A8 is binding: keys follow the descriptor's fixed order (no `.sort()`), a
 * missing key is null, keys outside the descriptor are dropped, and the digest is 64 lower-case hex
 * and stable for equal input. `vitest.setup.ts` polyfills `globalThis.crypto` with Web Crypto.
 */
import { describe, expect, it } from "vitest";
import { canonicalAttestedJson, sha256Hex } from "../attested";
import { attestedColumnNames } from "../descriptors";
import type { AttestedValues, ReviewableTable } from "../types";

const VALUES: AttestedValues = {
  manufacturer_id: 1,
  model_number: "SR-711",
  component_type: "subrack",
  depth_mm: 300,
};

describe("canonicalAttestedJson", () => {
  it("does not depend on the key order of the input", () => {
    const reordered: AttestedValues = {
      depth_mm: 300,
      component_type: "subrack",
      model_number: "SR-711",
      manufacturer_id: 1,
    };
    expect(canonicalAttestedJson("power_components", reordered)).toBe(
      canonicalAttestedJson("power_components", VALUES),
    );
  });

  it("writes a missing descriptor key as null and drops a key outside the descriptor", () => {
    const parsed = JSON.parse(
      canonicalAttestedJson("power_components", { ...VALUES, not_a_column: "dropped" } as AttestedValues),
    ) as Record<string, unknown>;
    expect(parsed.depth_mm).toBe(300);
    expect(parsed.height_mm).toBeNull();
    expect(parsed).not.toHaveProperty("not_a_column");
  });

  it.each(["power_components", "cabinets"] as const)("uses the %s descriptor order as JSON key order", (table) => {
    const json = canonicalAttestedJson(table as ReviewableTable, VALUES);
    expect(Object.keys(JSON.parse(json) as Record<string, unknown>)).toEqual([...attestedColumnNames(table)]);
  });
});

describe("sha256Hex", () => {
  it("is 64 lower-case hex characters and stable for equal input", async () => {
    const first = await sha256Hex(canonicalAttestedJson("power_components", VALUES));
    const second = await sha256Hex(canonicalAttestedJson("power_components", VALUES));
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);
  });

  it("differs when one value differs", async () => {
    const a = await sha256Hex(canonicalAttestedJson("power_components", VALUES));
    const b = await sha256Hex(canonicalAttestedJson("power_components", { ...VALUES, depth_mm: 301 }));
    expect(b).not.toBe(a);
  });
});
