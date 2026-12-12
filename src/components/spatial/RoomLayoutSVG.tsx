"use client";

/**
 * SVG floor plan renderer for battery room layouts.
 * Renders room outline, battery rack positions (color-coded by compliance),
 * clearance zone overlays, wall labels, and hover tooltips.
 * Pure presentational component — no data fetching.
 */
import React, { useState } from "react";
import type { BatteryPosition } from "@/lib/spatial/types";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import { IEEE_484 } from "@/lib/spatial/constants";

interface RoomLayoutSVGProps {
  room: { length: number; width: number };
  positions: BatteryPosition[];
  rackWidth: number;
  rackDepth: number;
  violations: ClearanceViolation[];
}

const PADDING = 0.5;
const WALL_LABEL_OFFSET = 0.3;

/** Count violations for a specific rack index. */
function violationsForRack(violations: ClearanceViolation[], rackIndex: number): number {
  return violations.filter((v) => v.placementIndex === rackIndex).length;
}

export default function RoomLayoutSVG({
  room,
  positions,
  rackWidth,
  rackDepth,
  violations,
}: RoomLayoutSVGProps): React.ReactElement {
  const [hoveredRack, setHoveredRack] = useState<number | null>(null);
  const [selectedRack, setSelectedRack] = useState<number | null>(null);

  const vbX = -PADDING;
  const vbY = -PADDING;
  const vbW = room.length + PADDING * 2;
  const vbH = room.width + PADDING * 2;

  const clearanceInset = IEEE_484.MAINTENANCE_ACCESS;

  return (
    <>
    <svg
      viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
      className="w-full h-auto border border-slate-700 rounded-lg bg-slate-950"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`Room layout: ${room.length}m x ${room.width}m with ${positions.length} battery racks`}
    >
      {/* Room outline */}
      <rect
        x={0}
        y={0}
        width={room.length}
        height={room.width}
        fill="none"
        stroke="#334155"
        strokeWidth={vbW * 0.005}
      />

      {/* Perimeter clearance zone */}
      <rect
        x={clearanceInset}
        y={clearanceInset}
        width={Math.max(0, room.length - clearanceInset * 2)}
        height={Math.max(0, room.width - clearanceInset * 2)}
        fill="none"
        stroke="#475569"
        strokeWidth={vbW * 0.003}
        strokeDasharray={`${vbW * 0.015} ${vbW * 0.01}`}
      />

      {/* Battery positions */}
      {positions.map((pos) => {
        const vCount = violationsForRack(violations, pos.rackIndex);
        const isHighlighted = hoveredRack === pos.rackIndex || selectedRack === pos.rackIndex;
        const fillColor = vCount > 0 ? "#ef4444" : "#10b981";
        const fillOpacity = isHighlighted ? 0.9 : 0.7;

        return (
          <g
            key={pos.rackId}
            onMouseEnter={() => setHoveredRack(pos.rackIndex)}
            onMouseLeave={() => setHoveredRack(null)}
            onClick={() => setSelectedRack(selectedRack === pos.rackIndex ? null : pos.rackIndex)}
            style={{ cursor: "pointer" }}
          >
            {/* Rack rectangle */}
            <rect
              x={pos.x}
              y={pos.y}
              width={rackWidth}
              height={rackDepth}
              fill={fillColor}
              fillOpacity={fillOpacity}
              stroke={isHighlighted ? "#ffffff" : fillColor}
              strokeWidth={vbW * 0.004}
              rx={vbW * 0.003}
            >
              <title>
                {`${pos.rackId} (${pos.x.toFixed(2)}m, ${pos.y.toFixed(2)}m) — ${vCount === 0 ? "Compliant" : `${vCount} violation${vCount > 1 ? "s" : ""}`}`}
              </title>
            </rect>

            {/* Rack label */}
            <text
              x={pos.x + rackWidth / 2}
              y={pos.y + rackDepth / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fill="white"
              fontSize={Math.min(rackWidth, rackDepth) * 0.35}
              fontWeight="bold"
              pointerEvents="none"
            >
              {pos.rackIndex + 1}
            </text>

            {/* Clearance overlay on hover or tap */}
            {isHighlighted && (
              <rect
                x={pos.x - IEEE_484.WORKING_SPACE}
                y={pos.y - IEEE_484.MAINTENANCE_ACCESS}
                width={rackWidth + IEEE_484.WORKING_SPACE * 2}
                height={rackDepth + IEEE_484.MAINTENANCE_ACCESS * 2}
                fill="none"
                stroke="#fbbf24"
                strokeWidth={vbW * 0.003}
                strokeDasharray={`${vbW * 0.01} ${vbW * 0.007}`}
                opacity={0.6}
                pointerEvents="none"
              />
            )}
          </g>
        );
      })}

      {/* Wall labels */}
      <text
        x={room.length / 2}
        y={-WALL_LABEL_OFFSET}
        textAnchor="middle"
        fill="#64748b"
        fontSize={vbW * 0.025}
      >
        North ({room.length.toFixed(1)}m)
      </text>
      <text
        x={room.length / 2}
        y={room.width + WALL_LABEL_OFFSET + vbW * 0.025}
        textAnchor="middle"
        fill="#64748b"
        fontSize={vbW * 0.025}
      >
        South
      </text>
      <text
        x={-WALL_LABEL_OFFSET}
        y={room.width / 2}
        textAnchor="middle"
        fill="#64748b"
        fontSize={vbW * 0.025}
        transform={`rotate(-90, ${-WALL_LABEL_OFFSET}, ${room.width / 2})`}
      >
        West ({room.width.toFixed(1)}m)
      </text>
      <text
        x={room.length + WALL_LABEL_OFFSET}
        y={room.width / 2}
        textAnchor="middle"
        fill="#64748b"
        fontSize={vbW * 0.025}
        transform={`rotate(90, ${room.length + WALL_LABEL_OFFSET}, ${room.width / 2})`}
      >
        East
      </text>

      {/* Legend */}
      <g transform={`translate(${vbW * 0.02}, ${-PADDING * 0.7})`}>
        <rect width={vbW * 0.02} height={vbW * 0.02} fill="#10b981" fillOpacity={0.7} rx={vbW * 0.002} />
        <text x={vbW * 0.03} y={vbW * 0.017} fill="#94a3b8" fontSize={vbW * 0.018}>
          Compliant
        </text>
        <rect x={vbW * 0.12} width={vbW * 0.02} height={vbW * 0.02} fill="#ef4444" fillOpacity={0.7} rx={vbW * 0.002} />
        <text x={vbW * 0.15} y={vbW * 0.017} fill="#94a3b8" fontSize={vbW * 0.018}>
          Violation
        </text>
      </g>
    </svg>

      {/* Selected rack info panel — replaces <title> tooltip on touch devices */}
      {selectedRack !== null && (() => {
        const pos = positions.find((p) => p.rackIndex === selectedRack);
        if (!pos) return null;
        const vCount = violationsForRack(violations, selectedRack);
        const rackViolations = violations.filter((v) => v.placementIndex === selectedRack);
        return (
          <div className="mt-2 rounded-lg border border-slate-700 bg-slate-800 p-3 text-sm">
            <div className="flex items-center justify-between mb-1">
              <span className="font-medium text-white">{pos.rackId}</span>
              <button
                onClick={() => setSelectedRack(null)}
                className="text-slate-400 hover:text-white text-xs min-h-[44px] min-w-[44px] flex items-center justify-center"
                aria-label="Close rack info"
              >
                Close
              </button>
            </div>
            <div className="text-slate-400">
              Position: ({pos.x.toFixed(2)}m, {pos.y.toFixed(2)}m)
            </div>
            <div className={vCount === 0 ? "text-emerald-400" : "text-red-400"}>
              {vCount === 0 ? "Compliant" : `${vCount} violation${vCount > 1 ? "s" : ""}`}
            </div>
            {rackViolations.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-red-300">
                {rackViolations.map((v, i) => (
                  <li key={i}>{v.type}: {v.suggestion}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })()}
    </>
  );
}
