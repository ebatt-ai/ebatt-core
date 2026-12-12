/**
 * EBATT-629 (ENCLCLEAR, C4): the scoring terms of an enclosed layout. Utilisation and compliance are scoreLayout's
 * (scoring.ts, unchanged); accessibility is measured on the front working space by the caller. Nothing here runs for
 * an undeclared request. Weights are JUDGEMENTS for owner review (ADR-043). Pure: no D1, no KV.
 */
import type { BatteryPosition, LayoutScores } from "./types";
import type { WallUnitFront } from "./wall-mount-rules";

/** JUDGEMENT weights of the enclosed terms (C4); the sector-preset terms share 1 − Σ of the terms present. */
export const ENCLOSED_SCORE_WEIGHTS = { WALL_ADJACENCY: 0.15, PROXIMITY: 0.15 } as const;

/** 1 mm: wall-mount-rules.ts EPS_M. */
const EPS_M = 0.001;

/** Share of units whose rear is within `rearGapM` + 1 mm of the rear wall: y = 0 for "north", x = 0 for "east". */
export function wallAdjacency(positions: readonly BatteryPosition[], front: WallUnitFront, rearGapM: number): number {
  if (positions.length === 0) return 0;
  const near = positions.filter((p) => (front === "north" ? p.y : p.x) <= rearGapM + EPS_M).length;
  return round3(near / positions.length);
}

/** 1 − mean unit-centre distance to `anchor` ÷ room diagonal, clamped to [0, 1]. */
export function proximity(
  positions: readonly BatteryPosition[], rackW: number, rackD: number,
  anchor: { x: number; y: number }, room: { length: number; width: number },
): number {
  if (positions.length === 0) return 0;
  const sum = positions.reduce((s, p) => s + Math.hypot(p.x + rackW / 2 - anchor.x, p.y + rackD / 2 - anchor.y), 0);
  return round3(Math.min(1, Math.max(0, 1 - sum / positions.length / Math.hypot(room.length, room.width))));
}

/** `base` plus the enclosed terms; composite = (1 − Σw)·base.composite + Σ w·term over the terms present. */
export function enclosedScores(base: LayoutScores, terms: { wallAdjacency: number; proximity?: number }): LayoutScores {
  const wW = ENCLOSED_SCORE_WEIGHTS.WALL_ADJACENCY;
  const wP = terms.proximity === undefined ? 0 : ENCLOSED_SCORE_WEIGHTS.PROXIMITY;
  const composite = round3((1 - wW - wP) * base.composite + wW * terms.wallAdjacency + wP * (terms.proximity ?? 0));
  return { ...base, composite, wallAdjacency: terms.wallAdjacency,
    ...(terms.proximity === undefined ? {} : { proximity: terms.proximity }) }; // omit-never-null
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
