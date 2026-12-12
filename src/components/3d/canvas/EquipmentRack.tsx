"use client";

import { useEffect, useRef } from "react";
import { Html } from "@react-three/drei";
import type { EquipmentRackSceneData, PositionedCabinet } from "@/lib/3d/scene-types";
import {
  EQUIPMENT_RACK_GROUP_ORDER,
  EQUIPMENT_RACK_TAG,
  equipmentRackMeshes,
  freeRuMarkers,
  rackTagAnchor,
} from "@/lib/3d/equipment-rack-geometry";
import { STUDIO_HTML_Z_INDEX_RANGE, slotLabelLayout, slotLeaderMeshes } from "@/lib/3d/scene-labels";

import DimensionAnnotation, { type DimensionAnnotationRef } from "../annotations/DimensionAnnotation";
import Block from "./Block";

export type EquipmentRackUnit = Extract<PositionedCabinet, { kind: "equipmentRack" }>;

type EquipmentRackProps = { cabinet: EquipmentRackUnit; showAnnotations?: boolean };

const BADGE_STYLE = { pointerEvents: "none" } as const;

/** ADR-025 procedural equipment rack (EBATT-597; PRD v2 §4.4 meshes 1–11). Blocks and Html
 *  badges only, never drei Text (ADR-035 decision 4). The group sits at the unit position:
 *  a wall cabinet's position.y is already its mounting height (plan §R3). */
export default function EquipmentRack({ cabinet, showAnnotations = false }: EquipmentRackProps): React.ReactElement {
  const { position, rotation, isCompliant, rackId, elevation: el } = cabinet;
  const meshes = [
    ...equipmentRackMeshes(el, { compliant: isCompliant }),
    ...(showAnnotations ? [...freeRuMarkers(el), ...slotLeaderMeshes(el)] : []),
  ];
  // EBATT-613: the rack draws as one block before the room's translucent walls; inside it the enclosure
  // panels (renderOrder 1, no depth write) draw last. Every other mesh keeps three's default renderOrder 0.
  return (
    <group
      name={rackId}
      userData={{ isSpatialCabinet: true }}
      position={[position.x, position.y, position.z]}
      rotation={[0, rotation, 0]}
      renderOrder={EQUIPMENT_RACK_GROUP_ORDER}
    >
      {meshes.map((m) => (
        <Block
          key={m.key}
          size={m.size}
          position={m.position}
          family={m.family}
          renderOrder={m.renderOrder ?? 0}
          materialProps={
            m.opacity === undefined
              ? { color: m.color }
              : { color: m.color, transparent: true, opacity: m.opacity, ...(m.depthWrite === false ? { depthWrite: false } : {}) }
          }
        />
      ))}
      <Html position={rackTagAnchor(el)} center style={BADGE_STYLE} zIndexRange={STUDIO_HTML_Z_INDEX_RANGE}>
        <div
          data-testid="equipment-rack-tag"
          className="bg-indigo-600 text-white text-[10px] px-1.5 py-0.5 rounded font-medium whitespace-nowrap"
        >
          {EQUIPMENT_RACK_TAG}
        </div>
      </Html>
      {showAnnotations && <EquipmentRackAnnotations el={el} />}
    </group>
  );
}

/** Meshes 9 and 11: the slot-label column right of the rack (one Html per slot, leaders drawn as
 *  Blocks by the parent; EBATT-602) and explicit-dims DimensionAnnotations (BUG-FIX-98). */
function EquipmentRackAnnotations({ el }: { el: EquipmentRackSceneData }): React.ReactElement {
  const widthRef = useRef<DimensionAnnotationRef>(null);
  const depthRef = useRef<DimensionAnnotationRef>(null);
  const heightRef = useRef<DimensionAnnotationRef>(null);
  useEffect(() => {
    widthRef.current?.update();
    depthRef.current?.update();
    heightRef.current?.update();
  }, [el]);
  const [hw, hd, h] = [el.widthM / 2, el.depthM / 2, el.heightM];
  const line = { textSize: 0.05, lineOffset: 0.2, color: "white", lineThickness: 2, visibleDistance: 100 } as const;
  return (
    <>
      {slotLabelLayout(el).map((l) => (
        <Html key={`label-${l.startRu}`} position={l.anchor} style={BADGE_STYLE} zIndexRange={STUDIO_HTML_Z_INDEX_RANGE}>
          <div
            data-testid="equipment-slot-badge"
            title={l.title}
            className="-translate-y-1/2 pointer-events-auto max-w-[13rem] truncate bg-slate-900/80 text-white text-[10px] leading-3 px-1 py-px rounded"
          >
            {l.text}
          </div>
        </Html>
      ))}
      <DimensionAnnotation
        ref={widthRef}
        dimension="width"
        {...line}
        rotationDirection="cw"
        anchor={[0, 1, -1]}
        label="Cabinet width"
        objectCenter={[0, h, -hd]}
        objectSize={[el.widthM, 0, 0]}
      />
      <DimensionAnnotation
        ref={depthRef}
        dimension="depth"
        {...line}
        rotationDirection="cw"
        anchor={[1, 1, 0]}
        label="Cabinet depth"
        objectCenter={[hw, h, 0]}
        objectSize={[0, 0, el.depthM]}
      />
      <DimensionAnnotation
        ref={heightRef}
        dimension="height"
        {...line}
        anchor={[-1, 0, -1]}
        label="Cabinet height"
        objectCenter={[-hw, h / 2, -hd]}
        objectSize={[0, h, 0]}
      />
    </>
  );
}
