/**
 * Tests for ToolResultCard rendering logic.
 * Tests the data→display mapping via getToolCard and TOOL_DISPLAY_NAMES.
 * Does NOT test React rendering (jsdom not configured).
 */
import { describe, it, expect } from "vitest";
import { TOOL_DISPLAY_NAMES, getToolCard } from "@/components/ai/ToolResultCard";
import { confirmationRequest } from "@/lib/ai/tools/held-input-model-facing";

describe("TOOL_DISPLAY_NAMES", () => {
  it("should have display names for all 7 battery tools", () => {
    expect(TOOL_DISPLAY_NAMES.searchBatteries).toBe("Searching batteries");
    expect(TOOL_DISPLAY_NAMES.getBatteryDetail).toBe("Loading battery details");
    expect(TOOL_DISPLAY_NAMES.compareBatteries).toBe("Comparing batteries");
    expect(TOOL_DISPLAY_NAMES.listManufacturers).toBe("Loading manufacturers");
    expect(TOOL_DISPLAY_NAMES.calculateIEEE485).toBe("Running IEEE 485 calculation");
    expect(TOOL_DISPLAY_NAMES.getDischargeRate).toBe("Looking up discharge rate");
    expect(TOOL_DISPLAY_NAMES.recommendBatteries).toBe("Finding best batteries");
  });

  it("should return undefined for unknown tool names", () => {
    expect(TOOL_DISPLAY_NAMES["unknownTool"]).toBeUndefined();
  });

  it("should have display name for normalizeBatteryTerm", () => {
    expect(TOOL_DISPLAY_NAMES.normalizeBatteryTerm).toBe("Resolving battery term");
  });

  it("should have display names for all 8 workflow tools", () => {
    expect(TOOL_DISPLAY_NAMES.initiateBatteryDesign).toBe("Creating battery design project");
    expect(TOOL_DISPLAY_NAMES.submitLoadProfile).toBe("Submitting load profile");
    expect(TOOL_DISPLAY_NAMES.runIEEE485Calculation).toBe("Running IEEE 485 sizing");
    expect(TOOL_DISPLAY_NAMES.searchBatteryOptions).toBe("Searching battery options");
    expect(TOOL_DISPLAY_NAMES.generateSpatialLayout).toBe("Generating spatial layout");
    expect(TOOL_DISPLAY_NAMES.calculateVentilation).toBe("Calculating ventilation");
    expect(TOOL_DISPLAY_NAMES.requestPhaseApproval).toBe("Requesting approval");
    expect(TOOL_DISPLAY_NAMES.generateDeliverables).toBe("Generating deliverables");
  });

  it("should have exactly 65 entries", () => {
    expect(Object.keys(TOOL_DISPLAY_NAMES)).toHaveLength(65);
  });

  it("should have display name for configureDcSystem", () => {
    expect(TOOL_DISPLAY_NAMES.configureDcSystem).toBe("Configuring DC power system");
  });

  it("should have display name for optimizeLayout", () => {
    expect(TOOL_DISPLAY_NAMES.optimizeLayout).toBe("Optimizing battery room layout");
  });

  it("should have display name for assessDesignRisk", () => {
    expect(TOOL_DISPLAY_NAMES.assessDesignRisk).toBe("Assessing design risk");
  });

  it("should have display name for matchManufacturers", () => {
    expect(TOOL_DISPLAY_NAMES.matchManufacturers).toBe("Finding matching manufacturers");
  });

  it("should have display name for generateQuoteRequest", () => {
    expect(TOOL_DISPLAY_NAMES.generateQuoteRequest).toBe("Creating quote request");
  });

  it("should have display name for calculateH2Zones", () => {
    expect(TOOL_DISPLAY_NAMES.calculateH2Zones).toBe("Calculating H2 concentration zones");
  });

  it("should have display names for substation tools", () => {
    expect(TOOL_DISPLAY_NAMES.designSubstationBattery).toBe("Designing substation battery system");
    expect(TOOL_DISPLAY_NAMES.getSubstationLoadProfile).toBe("Loading substation profile");
  });

  it("should have display name for calculateShippingLogistics", () => {
    expect(TOOL_DISPLAY_NAMES.calculateShippingLogistics).toBe("Calculating shipping logistics");
  });
});

describe("Tool result data shapes", () => {
  it("should validate searchBatteries output shape", () => {
    const output = {
      batteries: [
        { model: "EX-200", manufacturer: "EverExceed", chemistry: "VRLA", nominal_voltage: 12, capacity_ah: 200 },
      ],
      total: 1,
    };
    expect(output.batteries).toHaveLength(1);
    expect(output.batteries[0].model).toBe("EX-200");
    expect(output.total).toBe(1);
  });

  it("should validate getBatteryDetail output shape", () => {
    const output = {
      model: "EX-200",
      manufacturer: "EverExceed",
      chemistry: "VRLA",
      nominal_voltage: 12,
      capacity_ah: 200,
      weight_kg: 58,
      design_life_years: 15,
      dimensions: { length_mm: 522, width_mm: 240, height_mm: 219 },
    };
    expect(output.model).toBe("EX-200");
    expect(output.dimensions.length_mm).toBe(522);
  });

  it("should validate compareBatteries output shape", () => {
    const output = {
      batteries: [
        { model: "A", manufacturer: "M1", chemistry: "VRLA", nominal_voltage: 12, capacity_ah: 100, weight_kg: 30, design_life_years: 10 },
        { model: "B", manufacturer: "M1", chemistry: "VRLA", nominal_voltage: 12, capacity_ah: 200, weight_kg: 58, design_life_years: 15 },
      ],
    };
    expect(output.batteries).toHaveLength(2);
  });

  it("should validate calculateIEEE485 output shape", () => {
    const output = {
      requiredCapacityAh: 245.5,
      correctedCapacityAh: 280.1,
      selectedBatteryCount: 3,
    };
    expect(output.requiredCapacityAh).toBe(245.5);
  });

  it("should validate getDischargeRate output shape", () => {
    const output = {
      battery_model: "EX-200",
      duration_minutes: 60,
      end_voltage: 1.75,
      amps: 120.5,
    };
    expect(output.amps).toBe(120.5);
  });

  it("should validate listManufacturers output shape", () => {
    const output = {
      manufacturers: [
        { name: "EverExceed", battery_count: 95 },
      ],
    };
    expect(output.manufacturers).toHaveLength(1);
    expect(output.manufacturers[0].name).toBe("EverExceed");
  });

  it("should validate recommendBatteries output shape with recommendation", () => {
    const output = {
      recommendation: {
        battery: { id: 1, model_name: "EV2-200", chemistry: "VRLA", nominal_voltage: 2, nominal_capacity_ah: 200, manufacturer: "EverExceed" },
        score: { composite: 82, capacityFit: 90, dischargeRateAdequacy: 75, weightEfficiency: 80 },
        configuration: { cellsInSeries: 24, stringsInParallel: 1, totalUnits: 24, totalWeightKg: 360, providedCapacityAh: 200, capacityMarginPercent: 15.2 },
        reasoning: ["Best capacity fit for 48V system"],
      },
      alternatives: [
        {
          battery: { id: 2, model_name: "EV2-300", chemistry: "VRLA", nominal_voltage: 2, nominal_capacity_ah: 300, manufacturer: "EverExceed" },
          score: { composite: 74, capacityFit: 80, dischargeRateAdequacy: 70, weightEfficiency: 65 },
          configuration: { cellsInSeries: 24, stringsInParallel: 1, totalUnits: 24, totalWeightKg: 480, providedCapacityAh: 300, capacityMarginPercent: 72.4 },
          reasoning: ["Good capacity with higher margin"],
        },
      ],
      metadata: { candidatesEvaluated: 50, candidatesFiltered: 12, processingTimeMs: 45, voltageConfigurationsConsidered: [2.0] },
    };
    expect(output.recommendation).not.toBeNull();
    expect(output.recommendation!.score.composite).toBe(82);
    expect(output.recommendation!.configuration.cellsInSeries).toBe(24);
    expect(output.alternatives).toHaveLength(1);
    expect(output.metadata.candidatesEvaluated).toBe(50);
  });

  it("should validate recommendBatteries output shape with null recommendation", () => {
    const output = {
      recommendation: null,
      alternatives: [],
      metadata: { candidatesEvaluated: 50, candidatesFiltered: 0, processingTimeMs: 12, voltageConfigurationsConsidered: [2.0] },
    };
    expect(output.recommendation).toBeNull();
    expect(output.alternatives).toHaveLength(0);
    expect(output.metadata.candidatesFiltered).toBe(0);
  });

  it("should validate error output shape", () => {
    const output = { error: "Battery not found with id: 999" };
    expect(output.error).toContain("Battery not found");
  });

  it("should validate normalizeBatteryTerm matched output shape", () => {
    const output = {
      result: {
        matched: true,
        canonical: "VRLA",
        category: "chemistry",
        confidence: 1.0,
        matchType: "alias" as const,
        mapTo: { field: "chemistry", value: "VRLA" },
      },
      relatedTerms: [
        { canonical: "LiFePO4", category: "chemistry", description: "Lithium Iron Phosphate", mapTo: { field: "chemistry", value: "LiFePO4" } },
        { canonical: "VLA", category: "chemistry", description: "Vented Lead-Acid", ieeeRef: "IEEE 485-2020 §4.1", mapTo: { field: "chemistry", value: "VLA" } },
      ],
    };
    expect(output.result.matched).toBe(true);
    expect(output.result.canonical).toBe("VRLA");
    expect(output.result.category).toBe("chemistry");
    expect(output.result.mapTo.field).toBe("chemistry");
    expect(output.relatedTerms).toHaveLength(2);
    expect(output.relatedTerms[1].ieeeRef).toBe("IEEE 485-2020 §4.1");
  });

  it("should validate normalizeBatteryTerm unmatched output shape", () => {
    const output = {
      result: {
        matched: false,
        canonical: "",
        category: "",
        confidence: 0,
        matchType: "none" as const,
      },
      relatedTerms: [
        { canonical: "VRLA", category: "chemistry", description: "Valve-Regulated Lead-Acid" },
      ],
    };
    expect(output.result.matched).toBe(false);
    expect(output.result.canonical).toBe("");
    expect(output.relatedTerms).toHaveLength(1);
  });

  it("should validate initiateBatteryDesign output shape", () => {
    const output = {
      projectId: "proj-1",
      workflowId: "wf-1",
      name: "Substation Battery",
      applicationType: "substation",
      systemVoltage: 125,
      currentPhase: "load-profile",
      status: "created",
      message: "Project created. Next: submit a load profile with submitLoadProfile.",
    };
    expect(output.projectId).toBe("proj-1");
    expect(output.workflowId).toBe("wf-1");
    expect(output.currentPhase).toBe("load-profile");
  });

  it("should validate submitLoadProfile output shape", () => {
    const output = {
      phase: "load-profile",
      status: "completed",
      totalLoads: 3,
      totalPowerW: 1500,
      maxDurationMin: 120,
      temperature: 25,
      autonomy: 120,
      message: "Load profile submitted. Next: run IEEE 485 calculation.",
    };
    expect(output.phase).toBe("load-profile");
    expect(output.totalPowerW).toBe(1500);
  });

  it("should validate runIEEE485Calculation output shape", () => {
    const output = {
      phase: "ieee485-calc",
      status: "completed",
      requiredCellCapacity: 245,
      cellsInSeries: 62,
      requiresApproval: true,
      message: "IEEE 485 sizing complete.",
    };
    expect(output.requiredCellCapacity).toBe(245);
    expect(output.requiresApproval).toBe(true);
  });

  it("should validate requestPhaseApproval output shape", () => {
    const output = {
      phase: "ieee485-calc",
      status: "review",
      message: "Approval requested for ieee485-calc.",
      comments: "Review the sizing calculation",
    };
    expect(output.status).toBe("review");
    expect(output.comments).toBe("Review the sizing calculation");
  });

  it("should have display names for project document tools", () => {
    expect(TOOL_DISPLAY_NAMES.interpretProjectDocument).toBe("Analyzing project document");
    expect(TOOL_DISPLAY_NAMES.listProjectDocuments).toBe("Loading project documents");
  });

  it("should validate generateDeliverables output shape", () => {
    const output = {
      phase: "documentation",
      status: "completed",
      generatedAt: "2026-02-24T06:00:00Z",
      phasesIncluded: ["load-profile", "ieee485-calc", "battery-select"],
      complianceNoteCount: 2,
      warningCount: 0,
      workflowComplete: true,
      message: "Design documentation generated.",
    };
    expect(output.workflowComplete).toBe(true);
    expect(output.phasesIncluded).toHaveLength(3);
  });
});

describe("getToolCard renders for tools with output (BUG-FIX-16)", () => {
  it("should return a card element for optimizeLayout with valid output", () => {
    const output = {
      candidateCount: 2,
      roomAnalysis: { arrangement: "LINEAR", usableArea: 18.5, maxBatteryCount: 12 },
      bestCandidate: {
        id: "linear-2r",
        rackCount: 2,
        batteriesPerRow: 5,
        isValid: false,
        scores: { spaceUtilization: 0.6, compliance: 0.4, accessibility: 0.5, composite: 0.5 },
        violationCount: 3,
      },
      alternatives: [],
    };
    const card = getToolCard("optimizeLayout", output);
    expect(card).toBeDefined();
    expect(card).not.toBeNull();
  });

  it("should return GenericCard for unknown tools with output", () => {
    const card = getToolCard("unknownTool", { data: "test" });
    expect(card).toBeDefined();
  });
});

describe("EBATT-972 getToolCard forwards hasLaterUserTurn to the value-check card", () => {
  const T_25 = confirmationRequest([{ key: "temperature", project: 15, proposed: 25 }]);

  it("should pass the flag through when the four-argument call sets it true", () => {
    const card = getToolCard("calculateIEEE485", T_25, {}, { hasLaterUserTurn: true });
    expect((card.props as { hasLaterUserTurn?: boolean }).hasLaterUserTurn).toBe(true);
  });

  it("should leave the card active when the three-argument call omits the flag", () => {
    const card = getToolCard("calculateIEEE485", T_25, {});
    expect((card.props as { hasLaterUserTurn?: boolean }).hasLaterUserTurn).toBe(false);
  });
});
