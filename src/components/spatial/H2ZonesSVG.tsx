"use client";

/**
 * SVG heatmap renderer for H2 concentration zones.
 * Renders a color-coded floor plan showing hydrogen concentration levels
 * with battery zone outline, ventilation port markers, and wall labels.
 * Sparse rendering: safe cells use a single background fill; only non-safe
 * cells are rendered as individual <rect> elements.
 */
import React, { useState } from "react";
import type {
  ConcentrationGrid,
  ConcentrationCell,
  ConcentrationZone,
  BatteryZone,
  VentilationPort,
} from "@/lib/h2-visualization/types";
import { ZONE_COLORS, ZONE_LABELS } from "@/lib/h2-visualization/constants";

interface H2ZonesSVGProps {
  room: { length: number; width: number };
  grid: ConcentrationGrid;
  batteryZone: BatteryZone;
  ventilationPorts: VentilationPort[];
  selectedCell: { row: number; col: number } | null;
  onCellClick: ((row: number, col: number) => void) | null;
}

const PADDING = 0.8;
const WALL_LABEL_OFFSET = 0.4;

/** Map concentration value to opacity (0.4–0.9 range). */
function concentrationOpacity(concentration: number): number {
  const clamped = Math.min(Math.max(concentration, 0), 4);
  return 0.4 + (clamped / 4) * 0.5;
}

/** Get wall position (x, y) for a ventilation port marker. */
function getPortPosition(
  port: VentilationPort,
  room: { length: number; width: number },
): { x: number; y: number; rotation: number } {
  switch (port.wall) {
    case "north":
      return { x: port.offset, y: 0, rotation: 0 };
    case "south":
      return { x: port.offset, y: room.width, rotation: 180 };
    case "west":
      return { x: 0, y: port.offset, rotation: 270 };
    case "east":
      return { x: room.length, y: port.offset, rotation: 90 };
  }
}

/** Render a single ventilation port marker (triangle + label). */
function PortMarker({
  port,
  room,
  scale,
}: {
  port: VentilationPort;
  room: { length: number; width: number };
  scale: number;
}): React.ReactElement {
  const { x, y, rotation } = getPortPosition(port, room);
  const size = scale * 0.04;
  const isInlet = port.type === "inlet";
  const color = isInlet ? "#3b82f6" : "#f97316";

  return (
    <g transform={`translate(${x}, ${y}) rotate(${rotation})`}>
      {/* Arrow triangle pointing into (inlet) or out of (outlet) room */}
      <polygon
        points={
          isInlet
            ? `0,${-size} ${size},${size} ${-size},${size}`
            : `0,${size} ${size},${-size} ${-size},${-size}`
        }
        fill={color}
        fillOpacity={0.8}
        stroke={color}
        strokeWidth={scale * 0.003}
      />
      <title>
        {port.id}: {port.type} on {port.wall} wall at {port.offset.toFixed(1)}m
      </title>
    </g>
  );
}

export default function H2ZonesSVG({
  room,
  grid,
  batteryZone,
  ventilationPorts,
  selectedCell,
  onCellClick,
}: H2ZonesSVGProps): React.ReactElement {
  const [hoveredCell, setHoveredCell] = useState<{
    row: number;
    col: number;
  } | null>(null);

  const vbW = room.length + PADDING * 2;
  const vbH = room.width + PADDING * 2;
  const vbX = -PADDING;
  const vbY = -PADDING;

  const nonSafeCells = grid.cells.filter((c) => c.zone !== "safe");
  const fontSize = vbW * 0.022;

  const zones: ConcentrationZone[] = ["safe", "caution", "warning", "danger"];

  return (
    <>
      <svg
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        className="w-full h-auto border border-slate-700 rounded-lg bg-slate-950"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`H2 concentration zones: ${room.length}m x ${room.width}m room, ${grid.rows}x${grid.cols} grid`}
      >
        {/* Layer 1: Room outline */}
        <rect
          x={0}
          y={0}
          width={room.length}
          height={room.width}
          fill="none"
          stroke="#334155"
          strokeWidth={vbW * 0.005}
        />

        {/* Layer 2: Safe zone background fill */}
        <rect
          x={0}
          y={0}
          width={room.length}
          height={room.width}
          fill={ZONE_COLORS.safe}
          fillOpacity={0.15}
        />

        {/* Layer 3: Non-safe concentration cells */}
        {nonSafeCells.map((cell) => {
          const isSelected =
            selectedCell?.row === cell.row && selectedCell?.col === cell.col;
          const isHovered =
            hoveredCell?.row === cell.row && hoveredCell?.col === cell.col;

          return (
            <rect
              key={`${cell.row}-${cell.col}`}
              x={cell.centerX - grid.cellSize / 2}
              y={cell.centerY - grid.cellSize / 2}
              width={grid.cellSize}
              height={grid.cellSize}
              fill={ZONE_COLORS[cell.zone]}
              fillOpacity={concentrationOpacity(cell.concentration)}
              stroke={isSelected || isHovered ? "#ffffff" : "none"}
              strokeWidth={isSelected || isHovered ? vbW * 0.003 : 0}
              onMouseEnter={() =>
                setHoveredCell({ row: cell.row, col: cell.col })
              }
              onMouseLeave={() => setHoveredCell(null)}
              onClick={() => onCellClick?.(cell.row, cell.col)}
              style={onCellClick ? { cursor: "pointer" } : undefined}
            >
              <title>
                {`[${cell.row},${cell.col}] ${cell.concentration.toFixed(3)}% H₂ — ${cell.zone}`}
              </title>
            </rect>
          );
        })}

        {/* Layer 4: Battery zone outline */}
        <rect
          x={batteryZone.x}
          y={batteryZone.y}
          width={batteryZone.width}
          height={batteryZone.depth}
          fill="none"
          stroke="#3b82f6"
          strokeWidth={vbW * 0.005}
          strokeDasharray={`${vbW * 0.015} ${vbW * 0.01}`}
        />
        <text
          x={batteryZone.x + batteryZone.width / 2}
          y={batteryZone.y + batteryZone.depth / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#93c5fd"
          fontSize={fontSize * 0.9}
          pointerEvents="none"
        >
          Battery Zone
        </text>

        {/* Layer 5: Ventilation port markers */}
        {ventilationPorts.map((port) => (
          <PortMarker key={port.id} port={port} room={room} scale={vbW} />
        ))}

        {/* Layer 6: Wall labels */}
        <text
          x={room.length / 2}
          y={-WALL_LABEL_OFFSET}
          textAnchor="middle"
          fill="#64748b"
          fontSize={fontSize}
        >
          North ({room.length.toFixed(1)}m)
        </text>
        <text
          x={room.length / 2}
          y={room.width + WALL_LABEL_OFFSET + fontSize}
          textAnchor="middle"
          fill="#64748b"
          fontSize={fontSize}
        >
          South
        </text>
        <text
          x={-WALL_LABEL_OFFSET}
          y={room.width / 2}
          textAnchor="middle"
          fill="#64748b"
          fontSize={fontSize}
          transform={`rotate(-90, ${-WALL_LABEL_OFFSET}, ${room.width / 2})`}
        >
          West ({room.width.toFixed(1)}m)
        </text>
        <text
          x={room.length + WALL_LABEL_OFFSET}
          y={room.width / 2}
          textAnchor="middle"
          fill="#64748b"
          fontSize={fontSize}
          transform={`rotate(90, ${room.length + WALL_LABEL_OFFSET}, ${room.width / 2})`}
        >
          East
        </text>

        {/* Layer 7: Legend */}
        <g transform={`translate(${vbW * 0.02}, ${-PADDING * 0.8})`}>
          {zones.map((zone, i) => (
            <g key={zone} transform={`translate(${i * vbW * 0.22}, 0)`}>
              <rect
                width={vbW * 0.018}
                height={vbW * 0.018}
                fill={ZONE_COLORS[zone]}
                fillOpacity={0.8}
                rx={vbW * 0.002}
              />
              <text
                x={vbW * 0.025}
                y={vbW * 0.015}
                fill="#94a3b8"
                fontSize={vbW * 0.016}
              >
                {ZONE_LABELS[zone]}
              </text>
            </g>
          ))}
        </g>
      </svg>

      {/* Selected cell info panel — for touch devices */}
      {selectedCell !== null &&
        (() => {
          const cell = grid.cells.find(
            (c) => c.row === selectedCell.row && c.col === selectedCell.col,
          );
          if (!cell) return null;
          return (
            <div className="mt-2 rounded-lg border border-slate-700 bg-slate-800 p-3 text-sm">
              <div className="flex items-center justify-between mb-1">
                <span className="font-medium text-white">
                  Cell [{cell.row}, {cell.col}]
                </span>
                <button
                  onClick={() => onCellClick?.(cell.row, cell.col)}
                  className="text-slate-400 hover:text-white text-xs min-h-[44px] min-w-[44px] flex items-center justify-center"
                  aria-label="Close cell info"
                >
                  Close
                </button>
              </div>
              <div className="text-slate-400">
                Position: ({cell.centerX.toFixed(2)}m, {cell.centerY.toFixed(2)}
                m)
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Concentration:</span>
                <span
                  style={{ color: ZONE_COLORS[cell.zone] }}
                  className="font-medium"
                >
                  {cell.concentration.toFixed(3)}% H₂
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-400">Zone:</span>
                <span
                  style={{ color: ZONE_COLORS[cell.zone] }}
                  className="font-medium capitalize"
                >
                  {cell.zone}
                </span>
              </div>
            </div>
          );
        })()}
    </>
  );
}
