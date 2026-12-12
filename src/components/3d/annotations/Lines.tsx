"use client";

import { useRef } from "react";
import { Line, type LineProps } from "@react-three/drei/core/Line";
import { useFrame } from "@react-three/fiber";
import { type LineSegments } from "three";

import { useSharedSpring } from "./context";
import { type Dimension, type DimensionAnnotationProps } from "./DimensionAnnotation";

type LinesProps = Required<
  Pick<
    DimensionAnnotationProps,
    "dimension" | "color" | "depthTest" | "lineThickness" | "extensionLines"
  >
> & { dimensionSize: number; opacity?: number; offset: number };

export default function Lines({
  dimension,
  dimensionSize,
  offset,
  extensionLines,
  color,
  lineThickness,
  depthTest,
}: LinesProps): React.ReactElement {
  const springs = useSharedSpring();

  const lineRef = useRef<LineProps & LineSegments>(null!);
  const opacityRef = useRef(0);

  useFrame(() => {
    const opacity = springs.opacity.get();
    if (Math.abs(opacity - opacityRef.current) < 0.001) return;
    opacityRef.current = opacity;
    if (lineRef.current) {
      (lineRef.current.material as { opacity: number }).opacity = opacity;
    }
  });

  return (
    <Line
      name="DimensionAnnotation-Line"
      // @ts-expect-error the type ref from drei is overly complicated.
      ref={lineRef}
      points={getLinePointsForDimension(
        dimension,
        dimensionSize,
        offset,
        extensionLines,
      )}
      color={color}
      lineWidth={lineThickness}
      transparent
      depthTest={depthTest}
    />
  );
}

function getLinePointsForDimension(
  dimension: Dimension,
  dimensionSize: number,
  lineOffset: number,
  extensionLines: boolean,
): [number, number, number][] {
  switch (dimension) {
    case "width":
      return getLinePoints(dimensionSize, lineOffset, extensionLines);
    case "depth":
      return getLinePoints(dimensionSize, lineOffset, extensionLines).map(
        ([x, y, z]) => [z, y, x] as [number, number, number],
      );
    case "height":
      return getLinePoints(dimensionSize, lineOffset, extensionLines).map(
        ([x, y, z]) => [x, z, y] as [number, number, number],
      );
  }
}

function getLinePoints(
  dimensionSize: number,
  lineOffset: number,
  extensionLines: boolean,
): [number, number, number][] {
  return extensionLines
    ? [
        [-dimensionSize / 2, 0, 0],
        [-dimensionSize / 2, lineOffset, 0],
        [dimensionSize / 2, lineOffset, 0],
        [dimensionSize / 2, 0, 0],
      ]
    : [
        [-dimensionSize / 2, lineOffset, 0],
        [dimensionSize / 2, lineOffset, 0],
      ];
}
