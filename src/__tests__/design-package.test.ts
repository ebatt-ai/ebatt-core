/**
 * Tests for EBATT-050 Sprint 6 — Design Package feature.
 * Covers: package-tools.ts, data/route.ts, compiler.tsx helpers, persisted-result rendering.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
// EBATT-BUGFIX-1375 (#1375): these modules load here, while vitest collects the file,
// where no case budget applies. They used to load inside case bodies and a beforeEach,
// against the 5 s case budget (ToolResultCard alone costs about 1 s). The file never
// resets its module registry, so each module was already one instance per file; only
// the moment of loading moves.
import * as fs from "fs";
import * as path from "path";
import * as packageToolsMod from "@/lib/ai/tools/package-tools";
import * as compilerMod from "@/lib/design-package/compiler";
import { getToolCard, TOOL_DISPLAY_NAMES } from "@/components/ai/ToolResultCard";
import { GenericCard, ErrorCard } from "@/components/ai/cards/shared-cards";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import * as designPackageDataRoute from "@/app/api/v1/design-package/data/route";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

// ─── package-tools.ts ───

describe("package-tools", () => {
  describe("getAvailableItems", () => {
    // Import the function directly
    let getAvailableItems: typeof import("@/lib/ai/tools/package-tools").getAvailableItems;

    beforeEach(async () => {
      const mod = packageToolsMod;
      getAvailableItems = mod.getAvailableItems;
    });

    it("marks all items available when sizing and spatial results exist", () => {
      const workflow = {
        sizingResult: { requiredCellCapacity: 100 },
        spatialResult: { positions: [] },
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      expect(items).toHaveLength(9);
      // sizing/spatial-based items available (risk + logistics + container_loading_plan need step completion)
      expect(items.filter((i) => i.available)).toHaveLength(6);
    });

    it("marks sizing-dependent items unavailable when sizingResult is null", () => {
      const workflow = {
        sizingResult: null,
        spatialResult: { positions: [] },
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      const unavailable = items.filter((i) => !i.available);
      expect(unavailable.length).toBe(8);
      expect(unavailable.map((i) => i.type)).toContain("sizing_report");
      expect(unavailable.map((i) => i.type)).toContain("sld");
      expect(unavailable.map((i) => i.type)).toContain("compliance_cert");
      expect(unavailable.map((i) => i.type)).toContain("installation_checklist");
      expect(unavailable.map((i) => i.type)).toContain("maintenance_schedule");
    });

    it("marks floor plan unavailable when spatialResult is null", () => {
      const workflow = {
        sizingResult: { requiredCellCapacity: 100 },
        spatialResult: null,
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      const floorPlan = items.find((i) => i.type === "floor_plan");
      expect(floorPlan?.available).toBe(false);
      expect(floorPlan?.reason).toBeDefined();
    });

    it("marks all items unavailable when both results are null", () => {
      const workflow = {
        sizingResult: null,
        spatialResult: null,
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      expect(items.every((i) => !i.available)).toBe(true);
    });

    it("returns correct item types", () => {
      const workflow = {
        sizingResult: null,
        spatialResult: null,
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      const types = items.map((i) => i.type);
      expect(types).toEqual(["sizing_report", "floor_plan", "sld", "compliance_cert", "risk_report", "logistics_report", "installation_checklist", "maintenance_schedule", "container_loading_plan"]);
    });

    it("includes labels for all items", () => {
      const workflow = {
        sizingResult: null,
        spatialResult: null,
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      items.forEach((item) => {
        expect(item.label).toBeTruthy();
        expect(typeof item.label).toBe("string");
      });
    });

    it("provides reasons for unavailable items only", () => {
      const workflow = {
        sizingResult: { requiredCellCapacity: 100 },
        spatialResult: null,
        steps: [],
      } as unknown as Parameters<typeof getAvailableItems>[0];

      const items = getAvailableItems(workflow);
      items.forEach((item) => {
        if (item.available) {
          expect(item.reason).toBeUndefined();
        } else {
          expect(item.reason).toBeDefined();
        }
      });
    });
  });

  describe("createPackageTools", () => {
    it("registers generateProjectPackage and no compileDesignPackage (EBATT-551)", async () => {
      const { createPackageTools } = packageToolsMod;
      const mockEnv = { DB: {} } as Parameters<typeof createPackageTools>[0];
      expect(Object.keys(createPackageTools(mockEnv, testActor("user-123")))).toEqual(["generateProjectPackage"]);
    });
  });
});

// ─── compiler.tsx ───

describe("compiler helpers", () => {
  describe("WorkflowPackageData interface", () => {
    it("compiler module exports compilePackageBlob function", async () => {
      const mod = compilerMod;
      expect(typeof mod.compilePackageBlob).toBe("function");
    });

    it("compiler module exports WorkflowPackageData type", async () => {
      // Type-only check — if this compiles, the export exists
      const mod = compilerMod;
      expect(mod).toBeDefined();
    });
  });
});

// ─── ToolResultCard: a persisted compileDesignPackage result (EBATT-551) ───

describe("ToolResultCard after the compileDesignPackage withdrawal", () => {
  it("renders a persisted compileDesignPackage result through the shared cards (EBATT-551)", async () => {
    expect(getToolCard("compileDesignPackage", { workflowId: "w", availableItems: [] }).type).toBe(GenericCard);
    expect(getToolCard("compileDesignPackage", { error: "No project workflow found." }).type).toBe(ErrorCard);
    expect(TOOL_DISPLAY_NAMES).not.toHaveProperty("compileDesignPackage");
  });
});

// ─── System prompt ───

describe("system prompt", () => {
  it("does not route to the withdrawn compileDesignPackage and points at Assemble (EBATT-551)", async () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("## Design Package");
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("compileDesignPackage");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Assemble project package");
  });
});

// ─── chat/route.ts wiring ───

describe("chat route wiring", () => {
  it("imports createPackageTools in chat route source", async () => {
    // Cannot import chat/route.ts directly — it uses 'server-only'.
    // Verify the import statement exists in the source file instead.
    const routePath = path.resolve(
      __dirname,
      "../app/api/v1/ai/chat/route.ts",
    );
    const source = fs.readFileSync(routePath, "utf-8");
    expect(source).toContain("createPackageTools");
    expect(source).toContain("package-tools");
  });
});

// ─── data/route.ts ───

describe("design-package data route", () => {
  it("exports GET handler", async () => {
    const mod = designPackageDataRoute;
    expect(typeof mod.GET).toBe("function");
  });

  it("exports force-dynamic", async () => {
    const mod = designPackageDataRoute;
    expect(mod.dynamic).toBe("force-dynamic");
  });
});
