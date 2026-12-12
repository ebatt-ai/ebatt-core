"use client";

import { useRef } from "react";
import { Text } from "@react-three/drei/core/Text";
import { useFrame, useThree } from "@react-three/fiber";
import { type Group, Matrix4, type Object3D, Quaternion, Vector3 } from "three";

import { useSharedSpring } from "./context";
import {
  type Dimension,
  type DimensionAnnotationProps,
} from "./DimensionAnnotation";

type LabelProps = Required<
  Pick<
    DimensionAnnotationProps,
    | "anchor"
    | "color"
    | "depthTest"
    | "dimension"
    | "label"
    | "rotationDirection"
    | "textSize"
  >
> & {
  dimensionSize: number;
  offset: number;
};

type TextRef = Object3D & {
  fillOpacity: number;
};

/** EBATT-602: the caption's font scale (was the inline 0.8), in value-fontSize units. */
export const CAPTION_SCALE = 0.8;
/** EBATT-602: a text line box, in fontSize units. */
export const LINE_BOX = 1.2;

/**
 * EBATT-602 D3: the caption's +y in the billboarded stack (screen-up for every
 * camera). That is half a value line box plus half a caption line box plus a
 * 0.1·textSize gap, which is 1.18·textSize.
 */
export function getCaptionStackOffset(textSize: number): number {
  return textSize * ((LINE_BOX * (1 + CAPTION_SCALE)) / 2 + 0.1);
}

export default function Label({
  color,
  depthTest,
  dimension,
  dimensionSize,
  label,
  offset,
  textSize,
}: LabelProps): React.ReactElement {
  const springs = useSharedSpring();

  const stackRef = useRef<Group>(null!);
  const textRef = useRef<TextRef>(null!);
  const labelRef = useRef<TextRef>(null!);
  const opacityRef = useRef(0);

  const camera = useThree((state) => state.camera);

  useFrame(() => {
    const opacity = springs.opacity.get();

    // One billboard for the value+caption stack: the caption's +y offset is
    // screen-up for every camera, so the two never coincide (the per-text
    // layout separated them along the annotation's offset axis instead).
    if (opacity > 0.01 && stackRef.current?.parent) {
      camera.getWorldPosition(_cameraWorldPos);
      stackRef.current.getWorldPosition(_textWorldPos);
      computeBillboardLabelQuaternion(
        _textWorldPos,
        stackRef.current.parent.matrixWorld,
        _cameraWorldPos,
        undefined,
        stackRef.current.quaternion,
      );
    }
    if (Math.abs(opacity - opacityRef.current) < 0.001) return;
    opacityRef.current = opacity;

    if (textRef.current) textRef.current.fillOpacity = opacity;
    if (labelRef.current) labelRef.current.fillOpacity = opacity;
  });

  return (
    <group
      name="DimensionAnnotation-LabelStack"
      ref={stackRef}
      position={getLabelLocalPosition(dimension, offset, textSize, +1)}
    >
      <Text
        name="DimensionAnnotation-Text"
        ref={textRef}
        color={color}
        fontSize={textSize}
        anchorX="center"
        anchorY="middle"
        material-transparent={true}
        material-depthTest={false}
        fillOpacity={0}
      >
        {(dimensionSize * 1000).toFixed(0)} mm
      </Text>
      {label && (
        <Text
          name="DimensionAnnotation-Label"
          ref={labelRef}
          position={[0, getCaptionStackOffset(textSize), 0]}
          color={color}
          fontSize={textSize * CAPTION_SCALE}
          anchorX="center"
          anchorY="middle"
          material-transparent={true}
          material-depthTest={depthTest}
          fillOpacity={0}
        >
          {label || dimension}
        </Text>
      )}
    </group>
  );
}

const _m = new Matrix4();
const _q = new Quaternion();
const _eye = new Vector3();
const _up = new Vector3(0, 1, 0);
const _cameraWorldPos = new Vector3();
const _textWorldPos = new Vector3();

/**
 * Resolve the LOCAL quaternion to assign to a label <Text> so that its WORLD
 * orientation is a right-reading billboard facing `cameraWorldPos` with
 * approximate world-up. Pure: no three scene-graph mutation.
 *
 * out (if provided) is written and returned; otherwise a new Quaternion.
 *
 * Reading-direction guarantee: the resulting world basis [right, up, normal]
 * has determinant +1 (never mirrored) for any camera position, and the glyph
 * normal points toward the camera (text faces the viewer, not its back face).
 */
export function computeBillboardLabelQuaternion(
  textWorldPos: Vector3,
  parentWorldMatrix: Matrix4,
  cameraWorldPos: Vector3,
  worldUp: Vector3 = _up,
  out: Quaternion = new Quaternion(),
): Quaternion {
  // World orientation: glyph plane faces the camera, +Y ≈ worldUp.
  _eye.copy(cameraWorldPos);
  _m.lookAt(_eye, textWorldPos, worldUp); // +Z (normal) points toward camera
  const world = _q.setFromRotationMatrix(_m);
  // Local = parentWorldRotation⁻¹ · world  → billboard regardless of nesting.
  const parentRot = new Quaternion().setFromRotationMatrix(parentWorldMatrix);
  return out.copy(parentRot.invert()).multiply(world);
}

export const LABEL_LINE_EPSILON = 0.012; // ≤ textSize; z-fight nudge only

/**
 * Local position for a label <Text> so it sits on/next to its dimension line
 * midpoint (local (0, offset, 0) for width/depth, (0, 0, offset) for height).
 * Replaces the inline `[0, offset + textSize/2 + 0.01, 0]` literal that pushed
 * the text a stacked glyph-height above the line. Production passes +1 for
 * the whole value+caption stack (EBATT-602 D3: the caption is stacked
 * screen-up inside the billboarded group, see `getCaptionStackOffset`); -1
 * (the opposite side of the line) remains a supported input.
 *
 * Pure: references only (dimension, offset, textSize, lineOffsetSign) — never
 * the block/dimension size — so the distance-from-line is size-independent.
 */
export function getLabelLocalPosition(
  dimension: Dimension,
  offset: number,
  textSize: number,
  lineOffsetSign: 1 | -1,
): [number, number, number] {
  const gap = lineOffsetSign * (textSize * 0.55);
  return dimension === "height"
    ? [0, 0, offset + gap]
    : [0, offset + gap, 0];
}
