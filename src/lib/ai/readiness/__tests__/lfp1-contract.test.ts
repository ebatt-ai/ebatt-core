/**
 * EBATT-923 Sprint 3, cases 1–8: the LFP-1 contract stays in step with
 * `ieee485InputSchema` (top level) and `lithiumInputSchema` (the `lithium.*`
 * partition), and carries ADR-077's lithium defaults.
 *
 * `lfp1.ts` reaches `sizing.ts` -> `BATTERY_SPECS`, which imports "server-only",
 * so the module is stubbed exactly as the other readiness tests do.
 */
vi.mock("server-only", () => ({}));

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import { lithiumInputSchema } from "@/lib/calculations/shared/lithium-schema";
import { LFP1_CONTRACT } from "@/lib/ai/readiness/contracts/lfp1";
import type {
  ContractContext,
  ContractEntry,
  InputContract,
} from "@/lib/ai/readiness/types";

interface JsonNode {
  properties?: Record<string, JsonNode>;
  anyOf?: JsonNode[];
  allOf?: JsonNode[];
}

/** An optional object may arrive wrapped; find the branch that has properties. */
function objectNode(node: JsonNode | undefined): JsonNode | null {
  if (!node) return null;
  if (node.properties) return node;
  for (const child of [...(node.anyOf ?? []), ...(node.allOf ?? [])]) {
    const found = objectNode(child);
    if (found) return found;
  }
  return null;
}

function propertiesOf(schema: z.ZodType): Record<string, JsonNode> {
  return (
    objectNode(z.toJSONSchema(schema, { io: "input" }) as JsonNode)?.properties ??
    {}
  );
}

const coveredTop = (contract: InputContract): string[] =>
  [
    ...new Set(
      contract.entries.flatMap((entry) =>
        entry.schemaKey
          ? [entry.schemaKey.split(".")[0].split("[")[0]]
          : [],
      ),
    ),
  ].sort();

const coveredUnder = (contract: InputContract, prefix: string): string[] =>
  contract.entries
    .flatMap((entry) =>
      entry.schemaKey?.startsWith(prefix)
        ? [entry.schemaKey.slice(prefix.length)]
        : [],
    )
    .sort();

const notAskedTop = (contract: InputContract): string[] =>
  Object.keys(contract.notAsked)
    .filter((key) => !key.includes("[") && !key.includes("."))
    .sort();

const entryOf = (key: string): ContractEntry => {
  const entry = LFP1_CONTRACT.entries.find((candidate) => candidate.key === key);
  if (!entry) throw new Error(`missing contract entry: ${key}`);
  return entry;
};

const ctx: ContractContext = {
  method: "lfp1",
  batteryType: "lithium",
  systemVoltage: 48,
};

describe("LFP-1 contract parity and defaults (EBATT-923)", () => {
  it("1: covers every top-level schema key and declares no top-level notAsked key", () => {
    expect(coveredTop(LFP1_CONTRACT)).toEqual(
      Object.keys(propertiesOf(ieee485InputSchema)).sort(),
    );
    expect(notAskedTop(LFP1_CONTRACT)).toEqual([]);
  });

  it("2: covers every lithiumInputSchema key under a lithium. entry", () => {
    expect(coveredUnder(LFP1_CONTRACT, "lithium.")).toEqual(
      Object.keys(propertiesOf(lithiumInputSchema)).sort(),
    );
  });

  it("3: agingFactor is one optional entry with no default", () => {
    const entries = LFP1_CONTRACT.entries.filter(
      (entry) => entry.key === "agingFactor",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].kind).toBe("optional");
    expect(entries[0].defaultValue).toBeUndefined();
    expect(entries[0].defaultSource).toBeUndefined();
  });

  it("4: resolves the ADR-077 lithium defaults", () => {
    expect(entryOf("designMargin").defaultValue?.(ctx)).toBe(1.1);
    expect(entryOf("endOfDischargeVoltage").defaultValue?.(ctx)).toBe(2.8);
    expect(entryOf("lithium.usableFraction").defaultValue?.(ctx)).toBe(0.95);
    expect(entryOf("lithium.endOfLifeFraction").defaultValue?.(ctx)).toBe(0.8);
    expect(entryOf("lithium.continuousC").defaultValue?.(ctx)).toBe(1);
    expect(entryOf("lithium.rackAh").defaultValue?.(ctx)).toBe(100);
    expect(entryOf("lithium.minDischargeTemperature").defaultValue?.(ctx)).toBe(
      -20,
    );
    expect(entryOf("lithium.shortTimeTiers").defaultValue?.(ctx)).toEqual([]);
    expect(entryOf("lithium.startingCharge").defaultValue?.(ctx)).toBe(1);
    expect(entryOf("lithium.maxDischargeTemperature").defaultValue?.(ctx)).toBe(55);
    expect(entryOf("lithium.cellChemistry").defaultValue?.(ctx)).toBe("LFP");
  });

  it("5: cellsInSeries is optional", () => {
    expect(entryOf("lithium.cellsInSeries").kind).toBe("optional");
  });

  it("6: the remaining lithium fields are optional", () => {
    const optionalKeys = [
      "lithium.coldCapacityFraction",
      "lithium.recoverySeconds",
      "lithium.lowChargeContinuousC",
      "lithium.manufacturer",
      "lithium.model",
      "lithium.datasheetRevision",
      "lithium.currentRatingByTemperature",
      "lithium.chargeEfficiencyFactor",
    ];
    for (const key of optionalKeys) {
      expect(entryOf(key).kind).toBe("optional");
    }
  });

  it("7: keeps every common required entry", () => {
    const requiredKeys = [
      "loads",
      "autonomyMinutes",
      "temperature",
      "systemVoltage",
      "batteryType",
    ];
    for (const key of requiredKeys) {
      expect(entryOf(key).kind).toBe("required");
    }
  });

  it("8: declares only load-item notAsked keys and keeps the lithium parent optional", () => {
    expect(notAskedTop(LFP1_CONTRACT)).toEqual([]);
    for (const key of Object.keys(LFP1_CONTRACT.notAsked)) {
      expect(key.startsWith("loads[].")).toBe(true);
    }
    expect(entryOf("lithium").kind).toBe("optional");
  });
});
