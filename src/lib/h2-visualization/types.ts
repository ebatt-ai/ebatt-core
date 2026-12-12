/**
 * Type definitions for H2 concentration visualization engine.
 * Used by zone-calculator.ts, H2VentilationSVG, and the visualization API route.
 */

/** Wall identifier for ventilation port positioning. */
export type WallPosition = "north" | "south" | "east" | "west";

/** Ventilation port type — inlet brings fresh air, outlet exhausts H2-rich air. */
export type PortType = "inlet" | "outlet";

/** How a port drives air: a mechanical fan, or a free natural opening. Absent ⇒ unclassified
 *  (every port stored before EBATT-818), and every surface keeps its pre-EBATT-818 behaviour. */
export type PortAirflow = "natural" | "fan";

/** Concentration safety classification per EN 50272-2 thresholds. */
export type ConcentrationZone = "safe" | "caution" | "warning" | "danger";

/** A ventilation port positioned on a room wall. */
export interface VentilationPort {
  /** Unique identifier (e.g. "port-1"). */
  id: string;
  /** Which wall the port is on. */
  wall: WallPosition;
  /** Distance from the left/bottom corner of the wall (meters). */
  offset: number;
  /** Port type — inlet or outlet. */
  type: PortType;
  /**
   * Optional mounting height above floor (meters). Inlet low / outlet high feeds
   * the ventilation heightDifference stack-effect input and elevation drawings.
   * Ignored by the 2D zone calculator. (EBATT-245 P02)
   */
  heightM?: number;
  /** EBATT-818 (L(b)): fan or natural opening. Optional: absent on every stored port. */
  airflow?: PortAirflow;
}

/** Rectangular battery zone within the room (where H2 is generated). */
export interface BatteryZone {
  /** X position from room origin (meters). */
  x: number;
  /** Y position from room origin (meters). */
  y: number;
  /** Zone width along X axis (meters). */
  width: number;
  /** Zone depth along Y axis (meters). */
  depth: number;
}

/** A single cell in the concentration grid. */
export interface ConcentrationCell {
  /** Grid row index. */
  row: number;
  /** Grid column index. */
  col: number;
  /** Center X coordinate in room space (meters). */
  centerX: number;
  /** Center Y coordinate in room space (meters). */
  centerY: number;
  /** Estimated H2 concentration at this cell (percent by volume). */
  concentration: number;
  /** Safety zone classification. */
  zone: ConcentrationZone;
}

/** Complete concentration grid result. */
export interface ConcentrationGrid {
  /** Number of rows in the grid. */
  rows: number;
  /** Number of columns in the grid. */
  cols: number;
  /** Cell size in meters. */
  cellSize: number;
  /** Flat array of cells (row-major order: cells[row * cols + col]). */
  cells: ConcentrationCell[];
  /** Maximum concentration found in any cell (percent). */
  maxConcentration: number;
  /** Minimum concentration found in any cell (percent). */
  minConcentration: number;
}

/** Input parameters for H2 visualization. */
export interface H2VisualizationInput {
  /** Room dimensions. */
  room: {
    length: number;
    width: number;
    height: number;
  };
  /** Battery zone position and size within the room. */
  batteryZone: BatteryZone;
  /** Ventilation port positions (1-4 ports). */
  ventilationPorts: VentilationPort[];
  /** Hydrogen production rate from H2 venting engine (m3/h). */
  hydrogenProductionRate: number;
  /** Air changes per hour from H2 venting engine. */
  airChangesPerHour: number;
}

/** Zone summary statistics. */
export interface ZoneSummary {
  /** Zone classification. */
  zone: ConcentrationZone;
  /** Number of cells in this zone. */
  cellCount: number;
  /** Percentage of total room area in this zone. */
  areaPercent: number;
}

/** Complete visualization result. */
export interface H2VisualizationResult {
  /** Concentration grid data. */
  grid: ConcentrationGrid;
  /** Summary per zone classification. */
  zoneSummary: ZoneSummary[];
  /** Overall compliance status. */
  isCompliant: boolean;
  /** Percentage of room area in safe zone. */
  safeAreaPercent: number;
  /** Percentage of room area in danger zone. */
  dangerAreaPercent: number;
  /** Recommendations for improving ventilation. */
  recommendations: string[];
}
