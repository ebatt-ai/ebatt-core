/**
 * Mechanical layout auto-optimizer types.
 * Composition layer connecting cabinet packing with room spatial optimization.
 */
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import type { LayoutResult } from "@/lib/3d/layout-calculator";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { LayoutCandidate } from "@/lib/spatial/types";

/** Packing density mode. */
export type ProfileMode = "tight" | "optimal" | "generous";

/** Clearance multipliers applied to base DEFAULT_CLEARANCES. */
export interface ClearanceProfile {
  sideMultiplier: number;
  rearMultiplier: number;
  aboveTerminalsMultiplier: number;
  betweenBlocksMultiplier: number;
}

/** Input for the mechanical optimization pipeline. */
export interface MechanicalOptimizationInput {
  battery: {
    width: number;
    height: number;
    depth: number;
    name?: string;
  };
  room: {
    width: number;
    length: number;
    height: number;
    obstacles?: Array<{
      x: number;
      y: number;
      width: number;
      depth: number;
    }>;
  };
  totalBatteryCount: number;
  systemVoltage: number;
  validationMode?: "strict" | "auto_resolve";
  maxFallbackAttempts?: number;
  applicationCategory?: string;
  cabinetFilter?: { categories?: string[]; ids?: string[] };
}

/** A single packing profile for a cabinet+battery combination. */
export interface MechanicalProfile {
  mode: ProfileMode;
  cabinet: CabinetTemplate;
  cabinetsRequired: number;
  blocksPerCabinet: number;
  clearances: {
    rear: number;
    side: number;
    above_terminals: number;
    between_blocks: number;
    shelf_thickness: number;
    between_cabinets: number;
  };
  cabinetFootprintMeters: {
    width: number;
    depth: number;
    height: number;
  };
  layoutResult: LayoutResult;
  roomCompliant: boolean;
  roomWarnings: string[];
  roomLayoutCandidate: LayoutCandidate | null;
  sceneData: SceneData | null;
  fallbackAttempts: number;
  failedCabinets: string[];
}

/** Full result from the mechanical optimization pipeline. */
export interface MechanicalOptimizationResult {
  profiles: MechanicalProfile[];
  bestProfile: MechanicalProfile | null;
  candidateCabinetsEvaluated: number;
  validationMode: "strict" | "auto_resolve";
  processingTimeMs: number;
}
