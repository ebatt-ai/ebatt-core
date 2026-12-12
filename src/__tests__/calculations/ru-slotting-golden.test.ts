/**
 * RU-slotting goldens G1–G3 (EBATT-582 Sprint 4, spec §5 cases 1–8; ADR-023).
 * goldens.json is regenerated only via UPDATE_RU_GOLDENS=1; CI never sets it.
 * The G1 ranking is deliberately asserted only through the byte gate (Q1).
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PowerComponentInput } from "@/lib/components/types";
import type {
  EquipmentRackProfile, RuSlottingInput, RuSlottingResult,
} from "@/lib/calculations/shared/ru-slotting-types";
import { EQUIPMENT_RACK_PROFILES } from "@/lib/calculations/shared/equipment-rack-profiles";
import fixture from "./fixtures/ru-slotting/components.json";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Slotting = typeof import("@/lib/calculations/server/engine-ru-slotting");
let S: Slotting;
beforeAll(async () => {
  S = await import("@/lib/calculations/server/engine-ru-slotting");
});

const GOLDEN_PATH = fileURLToPath(new URL("./fixtures/ru-slotting/goldens.json", import.meta.url));
// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const P = (id: string): EquipmentRackProfile => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id) as EquipmentRackProfile;
const MCCB = "generic-mccb-panel-2u-125a";
const METER = "generic-meter-panel-1u";

const golden = (kw: number, profileId: string, explicit: string[] = [MCCB, METER]): RuSlottingInput => ({
  profiles: [P(profileId)],
  components: ROWS,
  demand: {
    explicit: explicit.map((componentId) => ({ componentId, quantity: 1 })),
    derived: { rectificationKw: kw, voltageDc: 48, redundancy: "n+1",
      moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos" },
  },
});
const G1_IN = golden(6, "wall-12u-600");
const G2_IN = golden(20, "floor-24u-600");
const G3_IN = golden(80, "wall-12u-600");
/** "startRu/ruHeight[:modulesFitted]" per slot, top-down. */
const view = (r: RuSlottingResult, i: number): string[] => r.candidates[i].slots.map((s) =>
  `${s.componentType} ${s.startRu}/${s.ruHeight}${s.modulesFitted !== undefined ? `:${s.modulesFitted}` : ""}`);

describe("RU-slotting goldens G1–G3 — EBATT-582 Sprint 4", () => {
  it("reproduces the committed goldens byte-for-byte (UPDATE_RU_GOLDENS=1 regenerates)", () => {
    const actual = JSON.stringify({ G1: S.optimizeRuSlotting(G1_IN), G2: S.optimizeRuSlotting(G2_IN),
      G3: S.optimizeRuSlotting(G3_IN) }, null, 2) + "\n";
    if (process.env.UPDATE_RU_GOLDENS === "1") writeFileSync(GOLDEN_PATH, actual);
    expect(existsSync(GOLDEN_PATH)).toBe(true);
    const committed = readFileSync(GOLDEN_PATH, "utf8");
    expect(JSON.parse(actual)).toEqual(JSON.parse(committed)); // readable diff first
    expect(actual).toBe(committed);                            // then the byte gate
  });

  it("G1: three feasible candidates with the derived totals; telecom-standard slots and heat margin", () => {
    const r = S.optimizeRuSlotting(G1_IN);
    expect(r.candidates).toHaveLength(3);
    expect(r.stats).toEqual({ evaluated: 3, feasible: 3, pruned: {} });
    expect(r.demandResolved).toEqual({ moduleCount: 4, subrackCount: 1, rectifierKwInstalled: 8 });
    for (const c of r.candidates) {
      expect(c.usedRu).toBe(4);
      expect(c.totalWeightKg).toBe(21.6);
      expect(c.totalHeatW).toBe(242);
      expect(c.reviewStatus).toBe("unreviewed");
      expect(c.dataGaps).toEqual([]);
    }
    const i = r.candidates.findIndex((c) => c.templateId === "telecom-standard");
    expect(view(r, i)).toEqual(["meter_panel 12/1", "mccb_panel 10/2", "subrack 9/1:4"]);
    expect(r.candidates[i].scores.heatMargin).toBe(0.597);
  });

  it("G2: telecom-standard ranks first with three contiguous sub-racks fitted 4/4/3", () => {
    const r = S.optimizeRuSlotting(G2_IN);
    expect(r.candidates[0].templateId).toBe("telecom-standard");
    expect(view(r, 0)).toEqual(["meter_panel 24/1", "mccb_panel 22/2", "subrack 21/1:4", "subrack 20/1:4", "subrack 19/1:3"]);
    expect(r.candidates[0].totalWeightKg).toBe(42.9);
    expect(r.candidates[0].totalHeatW).toBe(795);
  });

  it("G3: 80 kW overflows the 12U wall rack on every template", () => {
    const r = S.optimizeRuSlotting(G3_IN);
    expect(r.candidates).toEqual([]);
    expect(r.stats).toEqual({ evaluated: 3, feasible: 0, pruned: { ru_overflow: 3 } });
    expect(r.demandResolved).toEqual({ moduleCount: 41, subrackCount: 11, rectifierKwInstalled: 82 });
  });

  it("should rank by non-increasing composite and assign elevation ids best-first", () => {
    for (const inp of [G1_IN, G2_IN]) {
      const { candidates } = S.optimizeRuSlotting(inp);
      candidates.forEach((c, i) => {
        expect(c.id).toBe(`elevation-${i + 1}`);
        if (i > 0) expect(c.scores.composite).toBeLessThanOrEqual(candidates[i - 1].scores.composite);
      });
    }
  });

  it("should be deterministic across runs and explicit input order", () => {
    const once = JSON.stringify(S.optimizeRuSlotting(G1_IN));
    expect(JSON.stringify(S.optimizeRuSlotting(G1_IN))).toBe(once);
    expect(JSON.stringify(S.optimizeRuSlotting(golden(6, "wall-12u-600", [METER, MCCB])))).toBe(once);
  });

  it("should cap candidates at maxCandidates without changing stats", () => {
    const capped = S.optimizeRuSlotting({ ...G1_IN, maxCandidates: 1 });
    expect(capped.candidates).toHaveLength(1);
    expect(capped.candidates[0].id).toBe("elevation-1");
    expect(capped.stats).toEqual(S.optimizeRuSlotting(G1_IN).stats);
  });

  it("should throw RangeError naming unknown_component when the precondition is breached", () => {
    const bad = golden(6, "wall-12u-600", ["no-such-id"]);
    expect(() => S.optimizeRuSlotting(bad)).toThrow(RangeError);
    expect(() => S.optimizeRuSlotting(bad)).toThrow(/unknown_component/);
  });
});
