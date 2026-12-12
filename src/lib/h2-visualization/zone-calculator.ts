/**
 * H2 concentration zone calculator.
 * Generates a 2D grid of estimated hydrogen concentration values
 * using a simplified inverse-distance steady-state model.
 *
 * Pure calculation — no D1, no KV, no external dependencies.
 *
 * Model: C(x,y) = baseConc × sourceInfluence(x,y) × (1 - sinkInfluence(x,y))
 * where baseConc = Q / (ACH × V), sourced from H2 venting engine output.
 */
import type {
  H2VisualizationInput,
  H2VisualizationResult,
  ConcentrationGrid,
  ConcentrationCell,
  ConcentrationZone,
  ZoneSummary,
  VentilationPort,
  BatteryZone,
} from "./types";
import {
  CONCENTRATION_THRESHOLDS,
  GRID_CONFIG,
  MODEL_PARAMS,
} from "./constants";

/**
 * Calculate the concentration grid and zone summary for a room.
 * Returns the complete visualization result.
 */
export function calculateConcentrationZones(
  input: H2VisualizationInput,
): H2VisualizationResult {
  const grid = generateGrid(input);
  const zoneSummary = computeZoneSummary(grid);
  const recommendations = generateRecommendations(
    grid,
    zoneSummary,
    input,
  );
  const safeZone = zoneSummary.find((z) => z.zone === "safe");
  const dangerZone = zoneSummary.find((z) => z.zone === "danger");

  return {
    grid,
    zoneSummary,
    isCompliant: grid.maxConcentration < CONCENTRATION_THRESHOLDS.SAFE_MAX,
    safeAreaPercent: safeZone?.areaPercent ?? 0,
    dangerAreaPercent: dangerZone?.areaPercent ?? 0,
    recommendations,
  };
}

/**
 * Generate the concentration grid for the room.
 */
export function generateGrid(
  input: H2VisualizationInput,
): ConcentrationGrid {
  const { room, batteryZone, ventilationPorts } = input;
  const cellSize = computeCellSize(room.length, room.width);
  const cols = Math.max(
    GRID_CONFIG.MIN_CELLS,
    Math.min(GRID_CONFIG.MAX_CELLS, Math.ceil(room.length / cellSize)),
  );
  const rows = Math.max(
    GRID_CONFIG.MIN_CELLS,
    Math.min(GRID_CONFIG.MAX_CELLS, Math.ceil(room.width / cellSize)),
  );

  const effectiveCellWidth = room.length / cols;
  const effectiveCellHeight = room.width / rows;
  const roomVolume = room.length * room.width * room.height;
  const roomDiagonal = Math.sqrt(
    room.length * room.length + room.width * room.width,
  );

  const baseConcentration = computeBaseConcentration(
    input.hydrogenProductionRate,
    input.airChangesPerHour,
    roomVolume,
  );

  const portPositions = resolvePortPositions(ventilationPorts, room);
  const batteryCenter = {
    x: batteryZone.x + batteryZone.width / 2,
    y: batteryZone.y + batteryZone.depth / 2,
  };

  let maxConc = 0;
  let minConc = Infinity;
  const cells: ConcentrationCell[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const centerX = (c + 0.5) * effectiveCellWidth;
      const centerY = (r + 0.5) * effectiveCellHeight;

      const concentration = computeCellConcentration(
        centerX,
        centerY,
        baseConcentration,
        batteryZone,
        batteryCenter,
        portPositions,
        roomDiagonal,
      );

      maxConc = Math.max(maxConc, concentration);
      minConc = Math.min(minConc, concentration);

      cells.push({
        row: r,
        col: c,
        centerX: round4(centerX),
        centerY: round4(centerY),
        concentration: round4(concentration),
        zone: classifyZone(concentration),
      });
    }
  }

  return {
    rows,
    cols,
    cellSize: round4(effectiveCellWidth),
    cells,
    maxConcentration: round4(maxConc),
    minConcentration: round4(minConc === Infinity ? 0 : minConc),
  };
}

/**
 * Compute the target cell size based on room dimensions.
 * Uses TARGET_CELL_SIZE but adjusts if the room is very small or large.
 */
function computeCellSize(length: number, width: number): number {
  const shorter = Math.min(length, width);
  const targetCells = shorter / GRID_CONFIG.TARGET_CELL_SIZE;

  if (targetCells < GRID_CONFIG.MIN_CELLS) {
    return shorter / GRID_CONFIG.MIN_CELLS;
  }
  if (targetCells > GRID_CONFIG.MAX_CELLS) {
    return shorter / GRID_CONFIG.MAX_CELLS;
  }
  return GRID_CONFIG.TARGET_CELL_SIZE;
}

/**
 * Compute base (well-mixed) concentration.
 * Formula: C_base = (Q × 100) / (ACH × V)
 * Q in m3/h, V in m3, result in percent by volume.
 */
function computeBaseConcentration(
  hydrogenProductionRate: number,
  airChangesPerHour: number,
  roomVolume: number,
): number {
  if (airChangesPerHour <= 0 || roomVolume <= 0) {
    return hydrogenProductionRate > 0 ? 100 : 0;
  }
  return (hydrogenProductionRate * 100) / (airChangesPerHour * roomVolume);
}

/**
 * Convert wall-based port positions to room XY coordinates.
 */
function resolvePortPositions(
  ports: VentilationPort[],
  room: { length: number; width: number },
): Array<{ x: number; y: number; type: "inlet" | "outlet" }> {
  return ports.map((port) => {
    const pos = resolveWallPosition(port.wall, port.offset, room);
    return { ...pos, type: port.type };
  });
}

/**
 * Convert a wall + offset to XY coordinates.
 * Convention: North wall is at y=width, South at y=0,
 * East at x=length, West at x=0.
 */
function resolveWallPosition(
  wall: string,
  offset: number,
  room: { length: number; width: number },
): { x: number; y: number } {
  switch (wall) {
    case "north":
      return { x: offset, y: room.width };
    case "south":
      return { x: offset, y: 0 };
    case "east":
      return { x: room.length, y: offset };
    case "west":
      return { x: 0, y: offset };
    default:
      return { x: offset, y: 0 };
  }
}

/**
 * Compute the H2 concentration at a single grid cell.
 *
 * Model: concentration = baseConc × sourceInfluence × (1 - sinkInfluence)
 * Clamped to [MINIMUM_CONCENTRATION, 100].
 */
function computeCellConcentration(
  x: number,
  y: number,
  baseConcentration: number,
  batteryZone: BatteryZone,
  batteryCenter: { x: number; y: number },
  ports: Array<{ x: number; y: number; type: "inlet" | "outlet" }>,
  roomDiagonal: number,
): number {
  const sourceInf = computeSourceInfluence(
    x,
    y,
    batteryZone,
    batteryCenter,
    roomDiagonal,
  );
  const sinkInf = computeSinkInfluence(x, y, ports, roomDiagonal);

  const concentration = baseConcentration * sourceInf * (1 - sinkInf);
  return Math.max(MODEL_PARAMS.MINIMUM_CONCENTRATION, Math.min(100, concentration));
}

/**
 * Compute source influence at (x, y) — higher near battery zone.
 * Returns value in [0, 1].
 *
 * Uses inverse-distance from battery zone boundary.
 * Points inside the battery zone get influence = 1.0.
 */
function computeSourceInfluence(
  x: number,
  y: number,
  zone: BatteryZone,
  center: { x: number; y: number },
  roomDiagonal: number,
): number {
  const distToZone = distanceToRect(x, y, zone);

  if (distToZone <= 0) {
    return 1.0;
  }

  const maxRadius = roomDiagonal * MODEL_PARAMS.SOURCE_INFLUENCE_RADIUS;
  if (maxRadius <= 0) return 0;

  const normalizedDist = distToZone / maxRadius;
  if (normalizedDist >= 1.0) {
    return MODEL_PARAMS.MINIMUM_CONCENTRATION;
  }

  return Math.pow(1 - normalizedDist, MODEL_PARAMS.SOURCE_DECAY_EXPONENT);
}

/**
 * Compute sink (ventilation) influence at (x, y) — higher near outlet ports.
 * Returns value in [0, 1].
 *
 * Outlet ports pull H2 away (reduce concentration).
 * Inlet ports push fresh air in (also reduce concentration, but less effectively).
 * Uses maximum influence from the nearest effective port.
 */
function computeSinkInfluence(
  x: number,
  y: number,
  ports: Array<{ x: number; y: number; type: "inlet" | "outlet" }>,
  roomDiagonal: number,
): number {
  if (ports.length === 0) return 0;

  const maxRadius = roomDiagonal * MODEL_PARAMS.SINK_INFLUENCE_RADIUS;
  if (maxRadius <= 0) return 0;

  let maxInfluence = 0;

  for (const port of ports) {
    const dist = euclideanDistance(x, y, port.x, port.y);
    const normalizedDist = dist / maxRadius;

    if (normalizedDist >= 1.0) continue;

    let influence = Math.pow(
      1 - normalizedDist,
      MODEL_PARAMS.SINK_DECAY_EXPONENT,
    );

    if (port.type === "inlet") {
      influence *= 0.6;
    }

    maxInfluence = Math.max(maxInfluence, influence);
  }

  return Math.min(1.0, maxInfluence);
}

/**
 * Classify a concentration value into a safety zone.
 */
export function classifyZone(concentration: number): ConcentrationZone {
  if (concentration < CONCENTRATION_THRESHOLDS.SAFE_MAX) return "safe";
  if (concentration < CONCENTRATION_THRESHOLDS.CAUTION_MAX) return "caution";
  if (concentration < CONCENTRATION_THRESHOLDS.WARNING_MAX) return "warning";
  return "danger";
}

/**
 * Compute zone summary statistics from the grid.
 */
function computeZoneSummary(grid: ConcentrationGrid): ZoneSummary[] {
  const totalCells = grid.cells.length;
  const counts: Record<ConcentrationZone, number> = {
    safe: 0,
    caution: 0,
    warning: 0,
    danger: 0,
  };

  for (const cell of grid.cells) {
    counts[cell.zone]++;
  }

  const zones: ConcentrationZone[] = ["safe", "caution", "warning", "danger"];
  return zones.map((zone) => ({
    zone,
    cellCount: counts[zone],
    areaPercent: totalCells > 0 ? round2(counts[zone] / totalCells * 100) : 0,
  }));
}

/**
 * Generate recommendations based on the concentration analysis.
 */
function generateRecommendations(
  grid: ConcentrationGrid,
  zoneSummary: ZoneSummary[],
  input: H2VisualizationInput,
): string[] {
  const recs: string[] = [];
  const dangerZone = zoneSummary.find((z) => z.zone === "danger");
  const warningZone = zoneSummary.find((z) => z.zone === "warning");
  const outlets = input.ventilationPorts.filter((p) => p.type === "outlet");
  const inlets = input.ventilationPorts.filter((p) => p.type === "inlet");

  if (grid.maxConcentration >= CONCENTRATION_THRESHOLDS.WARNING_MAX) {
    recs.push(
      `Maximum concentration ${grid.maxConcentration.toFixed(2)}% exceeds warning threshold (${CONCENTRATION_THRESHOLDS.WARNING_MAX}%). Increase ventilation capacity.`,
    );
  }

  if (dangerZone && dangerZone.areaPercent > 0) {
    recs.push(
      `${dangerZone.areaPercent.toFixed(1)}% of room area is in the danger zone (>=${CONCENTRATION_THRESHOLDS.WARNING_MAX}% H2). Add exhaust outlets near the battery zone.`,
    );
  }

  if (warningZone && warningZone.areaPercent > 10) {
    recs.push(
      `${warningZone.areaPercent.toFixed(1)}% of room area is in the warning zone. Consider repositioning ventilation outlets closer to the battery area.`,
    );
  }

  if (outlets.length === 0) {
    recs.push(
      "No exhaust outlets defined. At least one outlet should be positioned near the ceiling above the battery zone per EN 50272-2.",
    );
  }

  if (inlets.length === 0 && outlets.length > 0) {
    recs.push(
      "No fresh air inlets defined. Cross-ventilation improves H2 dilution. Position inlets on the wall opposite to outlets.",
    );
  }

  if (recs.length === 0) {
    recs.push(
      "Ventilation configuration appears adequate. All areas below 1.0% H2 concentration.",
    );
  }

  return recs;
}

/** Euclidean distance between two points. */
function euclideanDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x1 - x2;
  const dy = y1 - y2;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Minimum distance from point (px, py) to rectangle.
 * Returns 0 if the point is inside the rectangle.
 */
function distanceToRect(
  px: number,
  py: number,
  rect: { x: number; y: number; width: number; depth: number },
): number {
  const clampedX = Math.max(rect.x, Math.min(px, rect.x + rect.width));
  const clampedY = Math.max(rect.y, Math.min(py, rect.y + rect.depth));
  return euclideanDistance(px, py, clampedX, clampedY);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
