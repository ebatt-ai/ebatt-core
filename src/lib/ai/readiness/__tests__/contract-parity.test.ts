/**
 * EBATT-923 Sprint 2, cases 1–8: the IEEE 485 contract stays in step with
 * `ieee485InputSchema`. When the schema gains, drops or renames a key, this file
 * fails — that is the build gate (§2.5, §4.9).
 *
 * Sprint 3 adds the LFP-1 partition (cases 9–11): `LFP1_CONTRACT` against
 * `lithiumInputSchema`, plus the load partition, which must hold for LFP too.
 * `selection.ts` joins with its own cases in Sprint 5.
 */
vi.mock("server-only", () => ({}));

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";
import { lithiumInputSchema } from "@/lib/calculations/shared/lithium-schema";
import { selectionInputSchema } from "@/lib/batteries/selection-schemas";
import { LFP1_CONTRACT } from "@/lib/ai/readiness/contracts/lfp1";
import { SELECTION_CONTRACT } from "@/lib/ai/readiness/contracts/selection";
import { IEEE485_CONTRACT } from "@/lib/ai/readiness/contracts/sizing";
import type { InputContract } from "@/lib/ai/readiness/types";

interface JsonNode {
  properties?: Record<string, JsonNode>;
  items?: JsonNode;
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

const notAskedUnder = (contract: InputContract, prefix: string): string[] =>
  Object.keys(contract.notAsked)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();

const itemKeys = (): string[] => {
  const loads = propertiesOf(ieee485InputSchema).loads;
  const item = objectNode(loads?.items);
  return Object.keys(item?.properties ?? {}).sort();
};

describe("IEEE 485 contract parity (EBATT-923)", () => {
  it("1: covers every top-level schema key and declares no top-level notAsked key", () => {
    expect(coveredTop(IEEE485_CONTRACT)).toEqual(
      Object.keys(propertiesOf(ieee485InputSchema)).sort(),
    );
    expect(notAskedTop(IEEE485_CONTRACT)).toEqual([]);
  });

  it("2: every notAsked key is a real loads item property with a non-empty reason", () => {
    const keys = itemKeys();
    for (const [key, reason] of Object.entries(IEEE485_CONTRACT.notAsked)) {
      expect(key.startsWith("loads[].")).toBe(true);
      expect(keys).toContain(key.slice("loads[].".length));
      expect(reason.trim().length).toBeGreaterThan(0);
    }
  });

  it("3: the loads item's keys are partitioned exactly by notAsked", () => {
    expect(itemKeys()).toEqual(notAskedUnder(IEEE485_CONTRACT, "loads[]."));
    expect(
      IEEE485_CONTRACT.entries.filter((entry) => entry.schemaKey === "loads"),
    ).toHaveLength(1);
  });

  it("4: names no key the schema lacks and repeats no non-null schemaKey", () => {
    const topKeys = Object.keys(propertiesOf(ieee485InputSchema));
    const schemaKeys = IEEE485_CONTRACT.entries
      .map((entry) => entry.schemaKey)
      .filter((key): key is string => key !== null);

    for (const schemaKey of schemaKeys) {
      expect(topKeys).toContain(schemaKey.split(".")[0].split("[")[0]);
    }
    expect(new Set(schemaKeys).size).toBe(schemaKeys.length);
  });

  it("5: autonomyMinutes is the only entry with a null schemaKey", () => {
    const nullKeys = IEEE485_CONTRACT.entries
      .filter((entry) => entry.schemaKey === null)
      .map((entry) => entry.key);
    expect(nullKeys).toEqual(["autonomyMinutes"]);
  });

  it("6: only defaultable entries carry both default resolvers", () => {
    for (const entry of IEEE485_CONTRACT.entries) {
      if (entry.kind === "defaultable") {
        expect(typeof entry.defaultValue).toBe("function");
        expect(typeof entry.defaultSource).toBe("function");
      } else {
        expect(entry.defaultValue).toBeUndefined();
        expect(entry.defaultSource).toBeUndefined();
      }
    }
  });

  it("7: every required entry asks a question and every entry key is unique", () => {
    for (const entry of IEEE485_CONTRACT.entries) {
      if (entry.kind === "required") {
        expect(entry.question.trim().length).toBeGreaterThan(0);
      }
    }
    const keys = IEEE485_CONTRACT.entries.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("8: method is ieee485 and lithium is the optional LFP-1 entry", () => {
    expect(IEEE485_CONTRACT.method).toBe("ieee485");
    const lithium = IEEE485_CONTRACT.entries.find(
      (entry) => entry.key === "lithium",
    );
    expect(lithium?.kind).toBe("optional");
    expect(lithium?.question).toMatch(/LFP-1/);
    expect(lithium?.question).toMatch(/lithium/i);
  });
});

describe("LFP-1 contract parity (EBATT-923)", () => {
  it("9: partitions every lithiumInputSchema key under lithium. and declares none notAsked", () => {
    expect(coveredUnder(LFP1_CONTRACT, "lithium.")).toEqual(
      Object.keys(propertiesOf(lithiumInputSchema)).sort(),
    );
    expect(notAskedUnder(LFP1_CONTRACT, "lithium.")).toEqual([]);
  });

  it("10: the loads item's keys are partitioned exactly by notAsked and one entry holds loads", () => {
    expect(itemKeys()).toEqual(notAskedUnder(LFP1_CONTRACT, "loads[]."));
    expect(
      LFP1_CONTRACT.entries.filter((entry) => entry.schemaKey === "loads"),
    ).toHaveLength(1);
  });

  it("11: declares no top-level notAsked key; every notAsked key is a load item with a reason", () => {
    expect(notAskedTop(LFP1_CONTRACT)).toEqual([]);
    for (const [key, reason] of Object.entries(LFP1_CONTRACT.notAsked)) {
      expect(key.startsWith("loads[].")).toBe(true);
      expect(reason.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("selection contract parity (EBATT-923)", () => {
  it("12: covers every selectionInputSchema key and declares none notAsked", () => {
    expect(coveredTop(SELECTION_CONTRACT)).toEqual(
      Object.keys(propertiesOf(selectionInputSchema)).sort(),
    );
    expect(notAskedTop(SELECTION_CONTRACT)).toEqual([]);
  });

  it("13: method is selection; every schemaKey is a live, unique top-level key", () => {
    expect(SELECTION_CONTRACT.method).toBe("selection");
    const topKeys = Object.keys(propertiesOf(selectionInputSchema));
    const schemaKeys = SELECTION_CONTRACT.entries
      .map((entry) => entry.schemaKey)
      .filter((key): key is string => key !== null);

    expect(schemaKeys).toHaveLength(SELECTION_CONTRACT.entries.length);
    for (const schemaKey of schemaKeys) {
      expect(topKeys).toContain(schemaKey.split(".")[0].split("[")[0]);
    }
    expect(new Set(schemaKeys).size).toBe(schemaKeys.length);
  });

  it("14: four required, one defaultable and nine optional entries partition the contract", () => {
    const byKind = (kind: string): string[] =>
      SELECTION_CONTRACT.entries
        .filter((entry) => entry.kind === kind)
        .map((entry) => entry.key);

    expect(byKind("required")).toEqual([
      "requiredCapacityAh",
      "systemVoltage",
      "chemistry",
      "dischargeTimeMinutes",
    ]);
    expect(byKind("defaultable")).toEqual(["endVoltagePerCell"]);
    expect(byKind("optional")).toEqual([
      "peakCurrentA",
      "continuousCurrentA",
      "peakDurationMinutes",
      "applicationType",
      "temperatureMin",
      "temperatureMax",
      "criticality",
      "maxResults",
      "userId",
    ]);
  });

  it("15: required entries ask a question, keys are unique, and only defaultable entries carry default resolvers", () => {
    for (const entry of SELECTION_CONTRACT.entries) {
      if (entry.kind === "required") {
        expect(entry.question.trim().length).toBeGreaterThan(0);
      }
      if (entry.kind === "defaultable") {
        expect(typeof entry.defaultValue).toBe("function");
        expect(typeof entry.defaultSource).toBe("function");
      } else {
        expect(entry.defaultValue).toBeUndefined();
        expect(entry.defaultSource).toBeUndefined();
      }
    }
    const entryKeys = SELECTION_CONTRACT.entries.map((entry) => entry.key);
    expect(new Set(entryKeys).size).toBe(entryKeys.length);
  });
});
