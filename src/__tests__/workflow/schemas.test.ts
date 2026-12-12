import { describe, it, expect } from "vitest";
import {
  createProjectSchema,
  loadProfileSchema,
  loadProfileEntrySchema,
  phaseTransitionSchema,
  approvalDecisionSchema,
  approvalRequestSchema,
  listProjectsSchema,
} from "@/lib/workflow/schemas";

describe("createProjectSchema", () => {
  it("should accept valid project input", () => {
    const result = createProjectSchema.safeParse({
      name: "Substation Battery System",
      description: "48V backup power for substation",
      applicationType: "substation",
      systemVoltage: 48,
    });
    expect(result.success).toBe(true);
  });

  it("should accept minimal project input (name only)", () => {
    const result = createProjectSchema.safeParse({ name: "Test Project" });
    expect(result.success).toBe(true);
  });

  it("should reject empty name", () => {
    const result = createProjectSchema.safeParse({ name: "" });
    expect(result.success).toBe(false);
  });

  it("should reject name exceeding 200 characters", () => {
    const result = createProjectSchema.safeParse({ name: "x".repeat(201) });
    expect(result.success).toBe(false);
  });

  it("should reject invalid application type", () => {
    const result = createProjectSchema.safeParse({
      name: "Test",
      applicationType: "nuclear",
    });
    expect(result.success).toBe(false);
  });
});

describe("loadProfileSchema", () => {
  const validEntry = {
    name: "Emergency Lighting",
    powerWatts: 500,
    durationMinutes: 60,
    priority: 1,
  };

  it("should accept valid load profile", () => {
    const result = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: 25,
      designAutonomyMinutes: 120,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.agingFactor).toBe(1.25);
      expect(result.data.designMargin).toBe(0.10);
    }
  });

  it("should default agingFactor to 1.25", () => {
    const result = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: 25,
      designAutonomyMinutes: 60,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.agingFactor).toBe(1.25);
    }
  });

  it("should default designMargin to 0.10", () => {
    const result = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: 25,
      designAutonomyMinutes: 60,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.designMargin).toBe(0.10);
    }
  });

  it("should reject empty loads array", () => {
    const result = loadProfileSchema.safeParse({
      loads: [],
      ambientTemperatureC: 25,
      designAutonomyMinutes: 60,
    });
    expect(result.success).toBe(false);
  });

  it("should reject temperature below -40C", () => {
    const result = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: -41,
      designAutonomyMinutes: 60,
    });
    expect(result.success).toBe(false);
  });

  it("should reject temperature above 60C", () => {
    const result = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: 61,
      designAutonomyMinutes: 60,
    });
    expect(result.success).toBe(false);
  });

  it("should accept temperature at boundaries (-40 and 60)", () => {
    const at40 = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: -40,
      designAutonomyMinutes: 60,
    });
    const at60 = loadProfileSchema.safeParse({
      loads: [validEntry],
      ambientTemperatureC: 60,
      designAutonomyMinutes: 60,
    });
    expect(at40.success).toBe(true);
    expect(at60.success).toBe(true);
  });
});

describe("loadProfileEntrySchema", () => {
  it("should reject priority = 4", () => {
    const result = loadProfileEntrySchema.safeParse({
      name: "Test",
      powerWatts: 100,
      durationMinutes: 30,
      priority: 4,
    });
    expect(result.success).toBe(false);
  });

  it("should accept priorities 1, 2, and 3", () => {
    for (const priority of [1, 2, 3]) {
      const result = loadProfileEntrySchema.safeParse({
        name: "Test",
        powerWatts: 100,
        durationMinutes: 30,
        priority,
      });
      expect(result.success).toBe(true);
    }
  });
});

describe("phaseTransitionSchema", () => {
  it("should accept all valid phases", () => {
    const phases = [
      "load-profile",
      "ieee485-calc",
      "battery-select",
      "spatial-layout",
      "ventilation",
      "documentation",
    ];
    for (const phase of phases) {
      const result = phaseTransitionSchema.safeParse({
        phase,
        action: "start",
      });
      expect(result.success).toBe(true);
    }
  });

  it("should reject invalid phase", () => {
    const result = phaseTransitionSchema.safeParse({
      phase: "invalid-phase",
      action: "start",
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid actions", () => {
    const actions = ["start", "complete", "fail", "skip", "request-review"];
    for (const action of actions) {
      const result = phaseTransitionSchema.safeParse({
        phase: "load-profile",
        action,
      });
      expect(result.success).toBe(true);
    }
  });
});

describe("approvalDecisionSchema", () => {
  it("should accept approve", () => {
    const result = approvalDecisionSchema.safeParse({ decision: "approve" });
    expect(result.success).toBe(true);
  });

  it("should accept reject", () => {
    const result = approvalDecisionSchema.safeParse({ decision: "reject" });
    expect(result.success).toBe(true);
  });

  it("should reject invalid decision", () => {
    const result = approvalDecisionSchema.safeParse({ decision: "maybe" });
    expect(result.success).toBe(false);
  });
});

describe("approvalRequestSchema", () => {
  it("should accept valid approval request", () => {
    const result = approvalRequestSchema.safeParse({
      phase: "ieee485-calc",
      comments: "Ready for review",
    });
    expect(result.success).toBe(true);
  });

  it("should reject comments exceeding 2000 characters", () => {
    const result = approvalRequestSchema.safeParse({
      phase: "ieee485-calc",
      comments: "x".repeat(2001),
    });
    expect(result.success).toBe(false);
  });
});

describe("listProjectsSchema", () => {
  it("should coerce string page numbers", () => {
    const result = listProjectsSchema.safeParse({ page: "3", pageSize: "10" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(3);
      expect(result.data.pageSize).toBe(10);
    }
  });

  it("should default page to 1 and pageSize to 20", () => {
    const result = listProjectsSchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.pageSize).toBe(20);
    }
  });

  it("should reject pageSize exceeding 50", () => {
    const result = listProjectsSchema.safeParse({ pageSize: 51 });
    expect(result.success).toBe(false);
  });
});
