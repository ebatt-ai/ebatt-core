"use client";

import { animated } from "@react-spring/three";
import { Cone } from "@react-three/drei/core/shapes";

import { useSharedSpring } from "./context";
import { type DimensionAnnotationProps } from "./DimensionAnnotation";

type ArrowProps = Required<
  Pick<DimensionAnnotationProps, "dimension" | "color" | "depthTest">
> & { dimensionSize: number; offset: number };

export default function Arrows({
  dimension,
  dimensionSize,
  offset,
  color,
  depthTest,
}: ArrowProps): React.ReactElement {
  const arrowSize = Math.max(Math.min(dimensionSize * 0.075, 0.25), 0.02);

  const springs = useSharedSpring();

  return (
    <>
      <Cone
        name="DimensionAnnotation-LeftArrow"
        args={[arrowSize * 0.25, arrowSize, 8]}
        position={[
          dimension !== "depth" ? -dimensionSize / 2 + arrowSize / 2 : 0,
          dimension !== "height" ? offset : 0,
          dimension === "depth"
            ? dimensionSize / 2 - arrowSize / 2
            : dimension === "height"
              ? offset
              : 0,
        ]}
        scale={[
          dimension !== "width" ? 0.1 : 1,
          1,
          dimension === "width" ? 0.1 : 1,
        ]}
        rotation={[
          dimension == "depth" ? Math.PI / 2 : 0,
          0,
          dimension !== "depth" ? Math.PI / 2 : 0,
        ]}
      >
        <animated.meshBasicMaterial
          opacity={springs.opacity}
          color={color}
          transparent
          depthTest={depthTest}
        />
      </Cone>
      <Cone
        name="DimensionAnnotation-RightArrow"
        args={[arrowSize * 0.25, arrowSize, 8]}
        position={[
          dimension !== "depth" ? dimensionSize / 2 - arrowSize / 2 : 0,
          dimension !== "height" ? offset : 0,
          dimension === "depth"
            ? -dimensionSize / 2 + arrowSize / 2
            : dimension === "height"
              ? offset
              : 0,
        ]}
        scale={[
          dimension !== "width" ? 0.1 : 1,
          1,
          dimension === "width" ? 0.1 : 1,
        ]}
        rotation={[
          dimension === "depth" ? -Math.PI / 2 : 0,
          0,
          dimension !== "depth" ? -Math.PI / 2 : 0,
        ]}
      >
        <animated.meshBasicMaterial
          opacity={springs.opacity}
          color={color}
          transparent
          depthTest={depthTest}
        />
      </Cone>
    </>
  );
}
