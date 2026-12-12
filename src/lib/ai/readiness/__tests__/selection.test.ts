/**
 * EBATT-923 Sprint 5, cases 1–10: the battery-selection contract stays in step
 * with `selectionInputSchema`, and `selectionMissing` derives the list from the
 * project record in-process — no D1, no route.
 *
 * `selectionMissing` imports `missing.ts` -> `lfp1.ts` -> `sizing.ts` ->
 * `BATTERY_SPECS`, which imports "server-only", so the module is stubbed exactly
 * as the other readiness tests do.
 */
vi.mock("server-only", () => ({}));

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { selectionInputSchema } from "@/lib/batteries/selection-schemas";
import { SELECTION_CONTRACT } from "@/lib/ai/readiness/contracts/selection";
import {
  resolveChemistry,
  selectionMissing,
} from "@/lib/ai/readiness/missing";
import type { InputContract, MissingEntry } from "@/lib/ai/readiness/types";
import type { ProjectContext } from "@/lib/project-context/types";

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

const keys = (entries: { key: string }[]): string[] => entries.map((entry) => entry.key);

/** The repository fixture idiom: only the fields a case names, cast once. */
function project(partial: Record<string, unknown>): ProjectContext {
  return {
    id: "p-923",
    stage: 9,
    name: "t",
    application: null,
    loadProfile: { presetId: null, steps: [] },
    standards: [],
    ...partial,
  } as unknown as ProjectContext;
}

/** Every required selection value staged; no end-of-discharge voltage. */
function staged(chemistryPreference: string, extra: Record<string, unknown> = {}): ProjectContext {
  return project({
    systemVoltageV: 110,
    chemistryPreference,
    backupTimeMinutes: 240,
    ieee485Result: { requiredAh: 227 },
    ...extra,
  });
}

const keysOf = (entries: MissingEntry[]): string[] => keys(entries);

describe("battery-selection contract parity (EBATT-923 Sprint 5)", () => {
  it("1: covers every selectionInputSchema key, declares none notAsked, and never lists optional keys (case 1)", () => {
    expect(coveredTop(SELECTION_CONTRACT)).toEqual(
      Object.keys(propertiesOf(selectionInputSchema)).sort(),
    );
    expect(Object.keys(SELECTION_CONTRACT.notAsked)).toEqual([]);

    for (const key of ["maxResults", "userId"]) {
      const entry = SELECTION_CONTRACT.entries.find((candidate) => candidate.key === key);
      expect(entry?.kind).toBe("optional");
      expect(keysOf(selectionMissing(project({})))).not.toContain(key);
    }
  });

  it("2: partitions the four required, one defaultable and nine optional entries (case 2)", () => {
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

  it("3: lists requiredCapacityAh only when the IEEE 485 result is not saved (case 3)", () => {
    const noResult = project({ systemVoltageV: 110, chemistryPreference: "VRLA" });
    expect(keysOf(selectionMissing(noResult))).toContain("requiredCapacityAh");

    const saved = project({
      systemVoltageV: 110,
      chemistryPreference: "VRLA",
      ieee485Result: { requiredAh: 227 },
    });
    expect(keysOf(selectionMissing(saved))).not.toContain("requiredCapacityAh");
  });

  it("4: the record satisfies dischargeTimeMinutes and endVoltagePerCell (case 4)", () => {
    const held = staged("VRLA", { sizingInputs: { endOfDischargeVpc: 1.85 } });
    const missing = keysOf(selectionMissing(held));

    expect(missing).not.toContain("dischargeTimeMinutes");
    expect(missing).not.toContain("endVoltagePerCell");
  });

  it("5: endVoltagePerCell is the only defaultable offer, with the per-chemistry default (case 5)", () => {
    const offered = selectionMissing(staged("VRLA"));

    expect(keysOf(offered)).toEqual(["endVoltagePerCell"]);
    expect(offered[0]).toMatchObject({
      key: "endVoltagePerCell",
      defaultable: true,
      default: 1.85,
    });

    const nicd = selectionMissing(staged("NiCd"));
    expect(nicd[0].default).toBe(1.0);

    const lithium = selectionMissing(staged("LiFePO4"));
    expect(lithium[0].default).toBe(2.8);
  });

  it("6: never lists an optional entry, even when the record holds some (case 6)", () => {
    const held = staged("VRLA", {
      application: "substation",
      temperatureRangeC: { min: 5, max: 35 },
      sizingInputs: { endOfDischargeVpc: 1.85 },
    });
    const optional = [
      "peakCurrentA",
      "continuousCurrentA",
      "peakDurationMinutes",
      "applicationType",
      "temperatureMin",
      "temperatureMax",
      "criticality",
      "maxResults",
      "userId",
    ];
    const missing = keysOf(selectionMissing(held));

    for (const key of optional) expect(missing).not.toContain(key);
  });

  it("7: a fully staged VRLA project with an EODV returns an empty list (case 7)", () => {
    const fully = staged("VRLA", { sizingInputs: { endOfDischargeVpc: 1.85 } });
    expect(selectionMissing(fully)).toEqual([]);
  });

  it("8: does not mutate the project (case 8)", () => {
    const subject = staged("VRLA");
    const before = JSON.parse(JSON.stringify(subject)) as unknown;

    selectionMissing(subject);

    expect(JSON.parse(JSON.stringify(subject))).toEqual(before);
  });

  it("9: an unmappable chemistry prepends exactly one chemistry entry; a mapped one adds none (case 9)", () => {
    const banana = selectionMissing(project({ systemVoltageV: 110, chemistryPreference: "banana" }));
    const chemistryEntries = banana.filter((entry) => entry.key === "chemistry");

    expect(chemistryEntries).toHaveLength(1);
    expect(banana[0].key).toBe("chemistry");
    expect(banana[0].defaultable).toBe(false);

    const mapped = selectionMissing(project({ systemVoltageV: 110, chemistryPreference: "vrla" }));
    expect(keysOf(mapped)).not.toContain("chemistry");
  });

  it("10: resolveChemistry rejects inherited object keys without throwing (case 10)", () => {
    for (const hostile of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(resolveChemistry(hostile)).toBeNull();
    }

    const missing = (() => {
      try {
        return selectionMissing(project({ systemVoltageV: 110, chemistryPreference: "constructor" }));
      } catch (error) {
        throw new Error(`selectionMissing threw on a hostile chemistry key: ${String(error)}`);
      }
    })();

    expect(missing.filter((entry) => entry.key === "chemistry")).toHaveLength(1);
  });
});
