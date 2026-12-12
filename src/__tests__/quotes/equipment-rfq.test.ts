/**
 * EBATT-666 Sprint 1: the version-1 `equipment_rack` RFQ source contract — the builder from
 * SceneData, the closed-shape parser, the serializer and the round trip.
 *
 * Proves: one line per slot with the catalogue envelope (483 mm faceplate, depth from metres,
 * weight and price null, reviewStatus verbatim), the rectifier-module and controller lines
 * (integrated adds none; slot and external add one), contiguous numbering, and that every
 * departure from the closed shape parses to null without coercion.
 * Does NOT prove: that quote_requests stores the contract (Sprint 3 probe RA-666a) or the schema
 * parity, which equipment-rfq-schema-parity.test.ts owns.
 */
import { describe, expect, it } from "vitest";
import type {
  EquipmentRackSceneSummary,
  EquipmentSlotSceneData,
  PositionedUnit,
  SceneData,
} from "@/lib/3d/scene-types";
import {
  EQUIPMENT_SOURCE_TYPE,
  EQUIPMENT_SOURCE_VERSION,
  buildEquipmentRfqSourceData,
  parseEquipmentRfqSourceData,
  serializeEquipmentRfqSourceData,
  type EquipmentRfqSourceData,
} from "@/lib/quotes/equipment-rfq";

function slot(overrides: Partial<EquipmentSlotSceneData>): EquipmentSlotSceneData {
  return {
    startRu: 10,
    ruHeight: 1,
    componentId: "component-1",
    componentType: "rectifier_module",
    label: "Rectifier",
    modelNumber: "MODEL-1",
    depthM: 0.3,
    reviewStatus: "unreviewed",
    ...overrides,
  };
}

function summary(overrides: Partial<EquipmentRackSceneSummary> = {}): EquipmentRackSceneSummary {
  return {
    elevationId: "elevation-1",
    profileId: "wall-12u-600",
    templateId: "compact-wall",
    usedRu: 4,
    freeRu: 8,
    totalWeightKg: 21.5,
    totalHeatW: 340,
    moduleCount: 2,
    subrackCount: 1,
    rectifierKwInstalled: 4,
    reviewStatus: "unreviewed",
    dataGaps: [],
    ...overrides,
  };
}

function scene(options: {
  summary?: EquipmentRackSceneSummary | null;
  slots?: EquipmentSlotSceneData[];
  cabinet?: boolean;
} = {}): SceneData {
  const { summary: provided = summary(), cabinet = true } = options;
  const slots = options.slots ?? [];
  // Only `elevation.slots` is read by the builder; the rest of the scene payload is unused.
  const unit = { kind: "equipmentRack", elevation: { slots } } as unknown as PositionedUnit;
  return {
    room: { length: 8, width: 6, height: 3 },
    cabinets: cabinet ? [unit] : [],
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "layout-1",
    ...(provided === null ? {} : { equipmentRack: provided }),
  };
}

function buildOrThrow(input: SceneData, projectId: string | null = "project-1"): EquipmentRfqSourceData {
  const source = buildEquipmentRfqSourceData(input, projectId);
  if (source === null) throw new Error("expected an equipment RFQ source");
  return source;
}

/** A parsed copy that tests mutate, exactly as a stored source would look. */
function sourceObject(): Record<string, unknown> {
  return JSON.parse(serializeEquipmentRfqSourceData(buildOrThrow(scene({ slots: [slot({})] })))) as Record<string, unknown>;
}

function parseObject(value: Record<string, unknown>): EquipmentRfqSourceData | null {
  return parseEquipmentRfqSourceData(JSON.stringify(value));
}

function firstLine(value: Record<string, unknown>): Record<string, unknown> {
  const lines = value.lines as Record<string, unknown>[];
  const [line] = lines;
  if (line === undefined) throw new Error("expected at least one line");
  return line;
}

describe("buildEquipmentRfqSourceData", () => {
  it("should build one line per slot with the catalogue envelope", () => {
    const input = scene({
      slots: [
        slot({
          componentId: "shelf-1", componentType: "subrack", modelNumber: "SHELF-1",
          label: "Shelf", ruHeight: 2, depthM: 0.45, reviewStatus: "verified",
        }),
        slot({
          componentId: "dist-1", componentType: "dc_distribution", modelNumber: "DIST-1",
          label: "Distribution", ruHeight: 1, depthM: null,
        }),
      ],
    });
    const source = buildOrThrow(input);
    expect(source).toMatchObject({
      version: EQUIPMENT_SOURCE_VERSION,
      projectId: "project-1",
      sceneRackId: "elevation-1",
      profileId: "wall-12u-600",
    });
    expect(source.lines.map((line) => line.lineNo)).toEqual([1, 2]);
    expect(source.lines[0]).toMatchObject({
      componentId: "shelf-1",
      componentType: "subrack",
      modelNumber: "SHELF-1",
      label: "Shelf",
      quantity: 1,
      reviewStatus: "verified",
      provenance: "catalog",
      envelope: { ruHeight: 2, widthMm: 483, depthMm: 450, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
    });
    expect(source.lines[1]?.envelope.depthMm).toBeNull();
    expect(source.lines[1]?.modelNumber).toBe("DIST-1");
    expect(source.lines[1]?.label).toBe("Distribution");
    expect(source.lines[1]?.reviewStatus).toBe("unreviewed");
  });

  it("should carry a null projectId verbatim", () => {
    expect(buildOrThrow(scene(), null).projectId).toBeNull();
  });

  it("should return null without an equipmentRack summary or its cabinet", () => {
    expect(buildEquipmentRfqSourceData(scene({ summary: null }), null)).toBeNull();
    expect(buildEquipmentRfqSourceData(scene({ cabinet: false }), null)).toBeNull();
  });

  it("should add the rectifier module with moduleCount and the controller line", () => {
    const input = scene({
      slots: [slot({ componentId: "shelf-1", componentType: "subrack" })],
      summary: summary({
        rectifierModule: {
          componentId: "module-1", modelNumber: "MODULE-1", name: "Rectifier module",
          reviewStatus: "verified", redundancy: "n+1",
        },
        controller: {
          provision: "slot", componentId: "controller-1", modelNumber: "CONTROLLER-1",
          name: "System controller", reviewStatus: "unreviewed",
        },
      }),
    });
    const source = buildOrThrow(input);
    expect(source.lines.map((line) => line.lineNo)).toEqual([1, 2, 3]);
    expect(source.lines[1]).toMatchObject({
      componentType: "rectifier_module",
      componentId: "module-1",
      modelNumber: "MODULE-1",
      label: "Rectifier module",
      quantity: 2,
      envelope: { ruHeight: null, widthMm: null, depthMm: null, weightKg: null },
      indicative: { unitPriceMinor: null, currency: null },
      reviewStatus: "verified",
      provenance: "catalog",
    });
    expect(source.lines[2]).toMatchObject({
      componentType: "controller",
      componentId: "controller-1",
      modelNumber: "CONTROLLER-1",
      label: "System controller",
      quantity: 1,
    });
  });

  it("should add one controller line for an external provision", () => {
    const source = buildOrThrow(scene({
      slots: [slot({})],
      summary: summary({
        controller: {
          provision: "external", componentId: "controller-x", modelNumber: "CONTROLLER-X",
          name: "Panel-mount controller", reviewStatus: "unreviewed",
        },
      }),
    }));
    expect(source.lines.map((line) => line.lineNo)).toEqual([1, 2]);
    expect(source.lines[1]?.componentType).toBe("controller");
    expect(source.lines[1]?.quantity).toBe(1);
    expect(source.lines[1]?.envelope).toEqual({
      ruHeight: null, widthMm: null, depthMm: null, weightKg: null,
    });
  });

  it("should add no controller line for an integrated provision", () => {
    const source = buildOrThrow(scene({
      slots: [slot({ componentId: "shelf-1", componentType: "subrack" })],
      summary: summary({ controller: { provision: "integrated", subrackName: "Shelf" } }),
    }));
    expect(source.lines).toHaveLength(1);
    expect(source.lines[0]?.componentType).toBe("subrack");
  });

  it("should declare the source type and version", () => {
    expect(EQUIPMENT_SOURCE_TYPE).toBe("equipment_rack");
    expect(EQUIPMENT_SOURCE_VERSION).toBe(1);
  });
});

describe("serializeEquipmentRfqSourceData / parseEquipmentRfqSourceData", () => {
  it("should round-trip a built source", () => {
    const source = buildOrThrow(scene({
      slots: [slot({ componentId: "shelf-1", componentType: "subrack" })],
      summary: summary({
        rectifierModule: {
          componentId: "module-1", modelNumber: "MODULE-1", name: "Module",
          reviewStatus: "verified", redundancy: "n+1",
        },
      }),
    }), null);
    expect(parseEquipmentRfqSourceData(serializeEquipmentRfqSourceData(source))).toEqual(source);
  });

  it("should return null for null and non-JSON input", () => {
    expect(parseEquipmentRfqSourceData(null)).toBeNull();
    expect(parseEquipmentRfqSourceData("not json")).toBeNull();
    expect(parseEquipmentRfqSourceData("")).toBeNull();
  });

  it("should return null for a malformed top level", () => {
    expect(parseEquipmentRfqSourceData("{}")).toBeNull();
    expect(parseObject({ ...sourceObject(), extra: true })).toBeNull();
    const wrongVersion = { ...sourceObject(), version: 2 };
    expect(parseObject(wrongVersion)).toBeNull();
    const emptyRack = { ...sourceObject(), sceneRackId: "" };
    expect(parseObject(emptyRack)).toBeNull();
    const missingProfile = { ...sourceObject(), profileId: undefined };
    expect(parseEquipmentRfqSourceData(JSON.stringify(missingProfile))).toBeNull();
  });

  it("should return null for a malformed line", () => {
    const extraKey = sourceObject();
    firstLine(extraKey).extra = true;
    expect(parseObject(extraKey)).toBeNull();

    const unknownType = sourceObject();
    firstLine(unknownType).componentType = "not_a_component";
    expect(parseObject(unknownType)).toBeNull();

    const unknownReview = sourceObject();
    firstLine(unknownReview).reviewStatus = "approved";
    expect(parseObject(unknownReview)).toBeNull();

    const unknownProvenance = sourceObject();
    firstLine(unknownProvenance).provenance = "guess";
    expect(parseObject(unknownProvenance)).toBeNull();

    const zeroQuantity = sourceObject();
    firstLine(zeroQuantity).quantity = 0;
    expect(parseObject(zeroQuantity)).toBeNull();

    const fractionalQuantity = sourceObject();
    firstLine(fractionalQuantity).quantity = 1.5;
    expect(parseObject(fractionalQuantity)).toBeNull();

    const stringLineNo = sourceObject();
    firstLine(stringLineNo).lineNo = "1";
    expect(parseObject(stringLineNo)).toBeNull();

    const stringEnvelope = sourceObject();
    (firstLine(stringEnvelope).envelope as Record<string, unknown>).widthMm = "483";
    expect(parseObject(stringEnvelope)).toBeNull();

    const fractionalPrice = sourceObject();
    (firstLine(fractionalPrice).indicative as Record<string, unknown>).unitPriceMinor = 12.5;
    expect(parseObject(fractionalPrice)).toBeNull();
  });

  it("should return null for a duplicate lineNo", () => {
    const duplicate = sourceObject();
    const first = firstLine(duplicate);
    const lines = duplicate.lines as Record<string, unknown>[];
    lines.push({ ...first });
    expect(parseObject(duplicate)).toBeNull();
  });
});
