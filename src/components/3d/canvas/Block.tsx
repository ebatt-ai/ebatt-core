"use client";

/**
 * Base component for rectangular elements: battery, shelf, wall, etc.
 */
import { useLayoutEffect, useRef } from "react";
import { type ThreeElements } from "@react-three/fiber";

import {
  resolveMaterialProps,
  type MaterialFamily,
} from "@/lib/3d/material-presets";

import DimensionAnnotation, {
  type DimensionAnnotationProps,
  type DimensionAnnotationRef,
} from "../annotations/DimensionAnnotation";

import { useQualityMode } from "./QualityModeContext";
import TransparentWhen from "./TransparentWhen";

type BlockProps = {
  transparent?: Record<string, number>;
  materialProps?: ThreeElements["meshStandardMaterial"];
  /** NEW: equipment family for Presentation-mode presets. Omitted → both modes
   *  render exactly as today (resolveMaterialProps identity path). */
  family?: MaterialFamily;
  size: [number, number, number];
  annotations?: Partial<
    Record<"width" | "depth" | "height", Partial<DimensionAnnotationProps>>
  >;
} & ThreeElements["mesh"];

export default function Block({
  transparent = {},
  materialProps = {
    color: "grey",
  },
  // Destructured — must NOT ride the rest-spread into <mesh {...props}>, or
  // R3F assigns it as an arbitrary property on the Object3D instance.
  family,
  annotations = {},
  size,
  ...props
}: BlockProps): React.ReactElement {
  const mode = useQualityMode();
  const dimensionAnnotationRefs = useRef<(DimensionAnnotationRef | null)[]>([]);

  useLayoutEffect(() => {
    dimensionAnnotationRefs.current.forEach((ref) => ref?.update());
  }, [size]);

  return (
    <mesh {...props} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial
        roughness={0.75}
        metalness={1}
        transparent
        opacity={0.96}
        {...resolveMaterialProps(mode, family, materialProps)}
      />
      <TransparentWhen
        {...{
          behind: !!transparent.behind,
          above: !!transparent.above,
          // EBATT-BUGFIX-573: `|| undefined`, not `|| 190` / `|| 20`. Those
          // degree-valued literals were unreachable (selected only when the
          // matching `!!` flag above is false, which short-circuits the read),
          // but now that the angles are live a threshold-less panel would get
          // sideAngle = 190 RADIANS and pin its `horizontal` to "front" —
          // corrupting the fields the EBATT-385 probe publishes. `undefined`
          // falls through to the hook's own defaults.
          behindAngle: transparent.behind || undefined,
          aboveAngle: transparent.above || undefined,
          opacity: 0.4,
        }}
      />

      {Object.entries(annotations).map(([dimension, dimensionProps], i) => {
        // Explicit-dims fallback (EBATT-293, extends BUG-FIX-98 Path B+): a Block
        // knows its own geometry, so its annotations never take DimensionAnnotation's
        // auto-detect world-AABB path (wrong under parent rotation on the spatial
        // render path). Caller-supplied objectSize/objectCenter still win.
        const anchor = dimensionProps.anchor ?? [0, 0, 0];
        const explicitDims = {
          objectSize: dimensionProps.objectSize ?? size,
          objectCenter:
            dimensionProps.objectCenter ??
            ([
              (anchor[0] * size[0]) / 2,
              (anchor[1] * size[1]) / 2,
              (anchor[2] * size[2]) / 2,
            ] as [number, number, number]),
        };
        return (
          <DimensionAnnotation
            // @ts-expect-error callback ref type mismatch with forwardRef
            ref={(el: DimensionAnnotationRef) =>
              (dimensionAnnotationRefs.current[i] = el)
            }
            key={dimension}
            dimension={dimension as "width" | "depth" | "height"}
            {...dimensionProps}
            {...explicitDims}
          />
        );
      })}
    </mesh>
  );
}
