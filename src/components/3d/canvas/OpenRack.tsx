"use client";

import { useEffect, useRef } from "react";
import { type Group } from "three";

import type {
  PositionedCabinet,
  RackUnitSceneData,
} from "@/lib/3d/spatial-bridge";
import { intercellLinks } from "@/lib/3d/detail-scene";
import { RACK_SCENE } from "@/lib/3d/rack-scene-bridge";

import DimensionAnnotation, {
  type DimensionAnnotationRef,
} from "../annotations/DimensionAnnotation";
import Block from "./Block";
import BatteryTerminals from "./details/BatteryTerminals";

/** Frame colors — MUST stay in sync with `DEFAULT_COLOR`/`NON_COMPLIANT_COLOR`
 *  in SpatialCabinet.tsx. Not imported from there: SpatialCabinet imports
 *  OpenRack for the rack dispatch (EBATT-301 §4.7), so a value import back
 *  would create a runtime module cycle. Kept in sync by comment + the parity
 *  tripwire in open-rack.test.tsx (the RACK_SCENE.UNIT_GAP_M precedent). */
export const RACK_DEFAULT_COLOR = "#1b1b1d";
export const RACK_NON_COMPLIANT_COLOR = "#7f1d1d";

type OpenRackProps = {
  cabinet: PositionedCabinet & { rack: RackUnitSceneData };
  showAnnotations?: boolean;
};

/**
 * Renders an open-frame battery rack (EBATT-301 §4.7): 4 corner posts,
 * per-tier decks + side rails, batteries seated per tier bottom-up, and a
 * single tier-pitch annotation. Rack-mode sibling of the box-cabinet path —
 * SpatialCabinet dispatches here when `cabinet.rack` is present.
 *
 * The group is floor-anchored: `tierDeckElevationsM` are floor-relative
 * bottom-up deck TOP-surface heights (rack-scene-bridge), so unlike the
 * cabinet path no `cabinet_y_offset` is applied — local Y grows up from 0.
 */
export default function OpenRack({
  cabinet,
  showAnnotations = false,
}: OpenRackProps): React.ReactElement {
  const { position, rotation, data, isCompliant, rack } = cabinet;

  const widthAnnotation = useRef<DimensionAnnotationRef>(null);
  const depthAnnotation = useRef<DimensionAnnotationRef>(null);
  const heightAnnotation = useRef<DimensionAnnotationRef>(null);
  const tierPitchAnnotation = useRef<DimensionAnnotationRef>(null);
  const groupRef = useRef<Group>(null);

  useEffect(() => {
    if (groupRef.current) {
      widthAnnotation.current?.update();
      depthAnnotation.current?.update();
      heightAnnotation.current?.update();
      tierPitchAnnotation.current?.update();
    }
  }, [data]);

  // Frame outer dims in meters — the bridge's `data` is meters-domain
  // (computeLayout frame pseudo-template → processBatterySystemData).
  const width = data.cabinet.width;
  const depth = data.cabinet.depth;
  const halfW = width / 2;
  const halfD = depth / 2;

  const frameColor = isCompliant ? RACK_DEFAULT_COLOR : RACK_NON_COMPLIANT_COLOR;

  // Defensive bound: never render more decks than supplied elevations. A
  // tierDeckElevationsM shorter than tierCount is an upstream contract
  // violation (§4.4 pins length === tierCount) — degrade, don't crash.
  const deckCount = Math.min(rack.tierCount, rack.tierDeckElevationsM.length);
  const topDeckElevation = rack.tierDeckElevationsM[deckCount - 1] ?? 0;
  // Posts always reach the tallest seated battery on the top deck, so a tall
  // battery never floats above the frame.
  const postHeight = Math.max(
    rack.frameHeightM,
    topDeckElevation + rack.batteryM.height,
  );
  const postX = halfW - RACK_SCENE.POST_SECTION_M / 2;
  const postZ = halfD - RACK_SCENE.POST_SECTION_M / 2;
  const railZ = halfD - RACK_SCENE.RAIL_SECTION_M / 2;
  // EBATT-313 Sprint 6: seated-battery centers for the terminal/link seam.
  // No nudge on the rack path — these ARE the literal Block positions.
  const centers: { x: number; y: number; z: number }[] = [];

  return (
    <group
      ref={groupRef}
      name={cabinet.rackId}
      // EBATT-389: the rack path needs its own tag — SpatialCabinet.tsx:69-76
      // early-returns here for `rack` units, so the box branch's tag never runs.
      userData={{ isSpatialCabinet: true }}
      position={[position.x, position.y, position.z]}
      rotation={[0, rotation, 0]}
    >
      {/* 4 corner posts. */}
      {[
        [-postX, -postZ],
        [postX, -postZ],
        [-postX, postZ],
        [postX, postZ],
      ].map(([x, z], i) => (
        <Block
          key={`post-${i}`}
          size={[RACK_SCENE.POST_SECTION_M, postHeight, RACK_SCENE.POST_SECTION_M]}
          position={[x, postHeight / 2, z]}
          family="rackFrame"
          materialProps={{ color: frameColor }}
        />
      ))}
      {/* Per tier: a deck whose TOP surface sits at the elevation (just below
          the batteries) + two side rails along X at the front/rear edges. */}
      {rack.tierDeckElevationsM.slice(0, deckCount).map((elevation, t) => [
        <Block
          key={`deck-${t}`}
          size={[width, RACK_SCENE.DECK_THICKNESS_M, depth]}
          position={[0, elevation - RACK_SCENE.DECK_THICKNESS_M / 2, 0]}
          family="rackFrame"
          materialProps={{ color: frameColor }}
        />,
        <Block
          key={`rail-${t}-front`}
          size={[width, RACK_SCENE.RAIL_SECTION_M, RACK_SCENE.RAIL_SECTION_M]}
          position={[0, elevation, railZ]}
          family="rackFrame"
          materialProps={{ color: frameColor }}
        />,
        <Block
          key={`rail-${t}-rear`}
          size={[width, RACK_SCENE.RAIL_SECTION_M, RACK_SCENE.RAIL_SECTION_M]}
          position={[0, elevation, -railZ]}
          family="rackFrame"
          materialProps={{ color: frameColor }}
        />,
      ])}
      {/* Batteries seated per tier (spec §5-Sprint-3, verbatim). */}
      {rack.perTierBatteryCounts.map((count, t) => {
        const rows = rack.tierDepthPositions[t] ?? 1;
        const cols = rack.unitsAlongLength;
        const pitchX = rack.batteryM.width + RACK_SCENE.UNIT_GAP_M;
        const rowSpanX =
          cols * rack.batteryM.width + (cols - 1) * RACK_SCENE.UNIT_GAP_M;
        return Array.from({ length: count }, (_, s) => {
          const col = s % cols;
          const row = Math.floor(s / cols); // engine caps count at rows*cols per tier
          const x = -rowSpanX / 2 + rack.batteryM.width / 2 + col * pitchX;
          const y = rack.tierDeckElevationsM[t] + rack.batteryM.height / 2;
          // Terminal face toward +Z (aisle): front row first, rear row behind it.
          const z =
            rows === 1
              ? 0
              : (row === 0 ? 1 : -1) *
                (rack.batteryM.depth / 2 + RACK_SCENE.UNIT_GAP_M / 2);
          centers.push({ x, y, z });
          return (
            <Block
              key={`t${t}-s${s}`}
              size={[rack.batteryM.width, rack.batteryM.height, rack.batteryM.depth]}
              position={[x, y, z]}
              family="battery"
              materialProps={{ color: cabinet.data.rendering.battery_color }}
            />
          );
        });
      })}
      {showAnnotations && (
        <DimensionAnnotation
          ref={widthAnnotation}
          dimension="width"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          rotationDirection="cw"
          anchor={[0, 1, -1]}
          label="Frame width"
          objectCenter={[0, rack.frameHeightM, -halfD]}
          objectSize={[width, 0, 0]}
        />
      )}
      {showAnnotations && (
        <DimensionAnnotation
          ref={depthAnnotation}
          dimension="depth"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          rotationDirection="cw"
          anchor={[1, 1, 0]}
          label="Frame depth"
          objectCenter={[halfW, rack.frameHeightM, 0]}
          objectSize={[0, 0, depth]}
        />
      )}
      {showAnnotations && (
        <DimensionAnnotation
          ref={heightAnnotation}
          dimension="height"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          anchor={[-1, 0, -1]}
          label="Frame height"
          objectCenter={[-halfW, rack.frameHeightM / 2, -halfD]}
          objectSize={[0, rack.frameHeightM, 0]}
        />
      )}
      {/* ONE tier-pitch annotation between deck 0 and deck 1 — only meaningful
          when there are ≥2 decks; a 1-tier rack has no pitch to dimension. */}
      {showAnnotations && deckCount >= 2 && (
        <DimensionAnnotation
          ref={tierPitchAnnotation}
          dimension="height"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          anchor={[1, 0, 1]}
          label="Tier pitch"
          objectCenter={[
            halfW,
            (rack.tierDeckElevationsM[0] + rack.tierDeckElevationsM[1]) / 2,
            halfD,
          ]}
          objectSize={[0, rack.tierSpacingM, 0]}
        />
      )}
      {/* EBATT-313 Sprint 6: internally gated (presentation-only). D4: JSX
          children evaluate in source order — the battery loop above populates
          `centers` before these props are built; keep this mount LAST. */}
      <BatteryTerminals
        centers={centers}
        batteryM={rack.batteryM}
        links={intercellLinks(centers, rack.batteryM)}
      />
    </group>
  );
}
