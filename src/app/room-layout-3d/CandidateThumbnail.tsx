"use client";

/**
 * EBATT-296 Sprint 3: pure-SVG top-down floor-plan thumbnail for a layout
 * candidate, shown inside each comparison card in LayoutResultsPanel.
 *
 * Presentational only — no state, no interactivity, no data fetching. The
 * coordinate convention and palette are copied from RoomLayoutSVG.tsx
 * (x → horizontal, y → vertical, meters as viewBox units, #10b981 compliant /
 * #ef4444 violating). Labels, legend, and hover affordances intentionally live
 * only in RoomLayoutSVG for the full 2D page — the thumbnail is a compact glance.
 */
import type { LayoutCandidate } from "@/lib/spatial/types";

interface CandidateThumbnailProps {
  candidate: LayoutCandidate;
  /** Room dims in meters (sceneData.room). */
  room: { length: number; width: number };
}

/** Per-rack violation lookup, matching RoomLayoutSVG's violationsForRack. */
function rackHasViolation(candidate: LayoutCandidate, rackIndex: number): boolean {
  return candidate.violations.some((v) => v.placementIndex === rackIndex);
}

export default function CandidateThumbnail({
  candidate,
  room,
}: CandidateThumbnailProps): React.ReactElement {
  // viewBox spans the room plus a 0.3m margin on every side (matches spec §4.4).
  const vbW = room.length + 0.6;
  const strokeWidth = vbW * 0.005;

  return (
    <svg
      viewBox={`-0.3 -0.3 ${room.length + 0.6} ${room.width + 0.6}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`${candidate.arrangement} floor plan: ${candidate.positions.length} racks in ${room.length}×${room.width} m room`}
      className="max-h-24 w-full"
    >
      {/* Room outline */}
      <rect
        x={0}
        y={0}
        width={room.length}
        height={room.width}
        fill="none"
        stroke="#334155"
        strokeWidth={strokeWidth}
      />

      {/* One rect per placed rack, colored by per-rack compliance. Key the
          violation lookup on pos.rackIndex — NOT the .map() array position —
          to match RoomLayoutSVG.violationsForRack (positions may be reordered
          relative to rackIndex). */}
      {candidate.positions.map((pos) => {
        // EBATT-624 DP6: an enclosure (rackIndex ≥ 1) of an `enclosures` candidate is drawn at its footprint.
        const e = pos.rackIndex >= 1 ? candidate.enclosureFootprint : undefined;
        return (
          <rect
            key={pos.rackId}
            x={pos.x}
            y={pos.y}
            width={e?.width ?? candidate.effectiveRackWidth}
            height={e?.depth ?? candidate.effectiveRackDepth}
            fill={rackHasViolation(candidate, pos.rackIndex) ? "#ef4444" : "#10b981"}
          />
        );
      })}
    </svg>
  );
}
