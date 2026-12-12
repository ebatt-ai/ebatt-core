"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { animated, useSpring } from "@react-spring/three";
import { type ThreeElements, useFrame } from "@react-three/fiber";
import { type Group, type Object3D, Vector3 } from "three";

import useRelativeCameraPosition, {
  type RelativeCameraPosition,
} from "../hooks/useRelativeCameraPosition";
import getSelectiveBoundingBox from "@/lib/3d/get-selective-bounding-box";

import Arrows from "./Arrows";
import { SpringContext } from "./context";
import getRelativePosition from "./getRelativePosition";
import Label from "./Label";
import Lines from "./Lines";

export type Dimension = "width" | "depth" | "height";

export type DimensionAnnotationProps = {
  dimension: Dimension;
  inset?: boolean;
  autoHide?: boolean;
  extensionLines?: boolean;
  arrows?: boolean;
  textSize?: number;
  lineOffset?: number;
  color?: string;
  lineThickness?: number;
  label?: string;
  rotationDirection?: "cw" | "ccw";
  visibleDistance?: number;
  depthTest?: boolean;
  anchor?: [number, number, number];
  objectCenter?: [number, number, number] | null;
  objectSize?: [number, number, number] | null;
} & ThreeElements["group"];

export type DimensionAnnotationRef = {
  update: () => void;
};

const epsilon = 0.001;
const size = new Vector3();

const DimensionAnnotation = forwardRef<
  DimensionAnnotationRef,
  DimensionAnnotationProps
>(
  (
    {
      dimension,
      inset = false,
      extensionLines = true,
      arrows = true,
      autoHide = true,
      textSize = 0.1,
      lineOffset = 0.1,
      color = "black",
      lineThickness = 1,
      label = "",
      rotationDirection = "ccw",
      visibleDistance = 4,
      depthTest = false,
      anchor = [0, 0, 0],
      objectCenter,
      objectSize,
      ...props
    },
    ref,
  ) => {
    const offset = inset ? -lineOffset : lineOffset;

    useImperativeHandle(ref, () => ({
      update: () => setUpdateCounter((prev) => prev + 1),
    }));
    const [updateCounter, setUpdateCounter] = useState(0);

    const groupRef = useRef<Group>(null!);

    const [position, setPosition] = useState<[number, number, number]>([
      0, 0, 0,
    ]);
    const [dimensionSize, setdimensionSize] = useState<number>(0);

    const relativeCameraPosition = useRelativeCameraPosition(groupRef);

    const [springs, api] = useSpring(() => ({
      opacity: 0,
      rotation: getAnnotationRotation(
        dimension,
        rotationDirection,
        anchor,
        relativeCameraPosition.current,
      ),
      config: { mass: 1, tension: 170, friction: 26 },
      onStart: () => {
        if (groupRef.current) {
          groupRef.current.visible = true;
        }
      },
    }));

    useEffect(() => {
      if (objectSize && objectCenter) {
        // Explicit-prop path: caller-supplied local-space dims, skip bbox traversal.
        // Bypasses world-AABB-after-rotation (Bug A) and child-overflow inflation (Bug B).
        setPosition(objectCenter);
        const newDimensionSize =
          dimension === "width"
            ? objectSize[0]
            : dimension === "height"
              ? objectSize[1]
              : objectSize[2];
        setdimensionSize(newDimensionSize);
      } else if (groupRef.current) {
        const parent = groupRef.current.parent as Object3D;

        const positionTemp = getRelativePosition(parent, anchor);
        setPosition(positionTemp);

        const bbox = getSelectiveBoundingBox(parent, "DimensionAnnotation");
        bbox.getSize(size);

        const newDimensionSize =
          dimension === "width"
            ? size.x
            : dimension === "height"
              ? size.y
              : size.z;
        setdimensionSize(newDimensionSize);
      }
    }, [updateCounter, objectSize, objectCenter, dimension, anchor]);

    useFrame(() => {
      const opacity = getAnnotationOpacity(
        dimension,
        autoHide,
        visibleDistance,
        relativeCameraPosition.current,
      );

      if (opacity > 0.02) {
        api.start({
          opacity,
          rotation: getAnnotationRotation(
            dimension,
            rotationDirection,
            anchor,
            relativeCameraPosition.current,
          ),
        });
      } else {
        api.start({ opacity });
      }
    });

    return (
      <animated.group
        name="DimensionAnnotation-Group"
        ref={groupRef}
        position={position}
        rotation={springs.rotation as unknown as [number, number, number]}
        {...props}
        visible={true}
      >
        {dimensionSize > epsilon && (
          <SpringContext.Provider value={springs}>
            <Lines
              dimension={dimension}
              dimensionSize={dimensionSize}
              offset={offset}
              color={color}
              depthTest={depthTest}
              lineThickness={lineThickness}
              extensionLines={extensionLines}
            />
            {arrows && Number((dimensionSize * 1000).toFixed(0)) > 45 && (
              <Arrows
                dimension={dimension}
                dimensionSize={dimensionSize}
                offset={offset}
                color={color}
                depthTest={depthTest}
              />
            )}
            <Label
              anchor={anchor}
              dimension={dimension}
              dimensionSize={dimensionSize}
              rotationDirection={rotationDirection}
              label={label}
              offset={offset}
              color={color}
              depthTest={depthTest}
              textSize={textSize}
            />
          </SpringContext.Provider>
        )}
      </animated.group>
    );
  },
);

export function getAnnotationOpacity(
  dimension: "width" | "depth" | "height",
  autoHide: boolean,
  visibleDistance: number,
  { distance, horizontal, vertical }: RelativeCameraPosition,
): number {
  const minOpacity = 0.01;
  if (!autoHide) return 1;

  if (distance > visibleDistance) {
    return minOpacity;
  }
  const isAbove = vertical === "above";

  switch (dimension) {
    case "width":
      if (!isAbove) {
        if (horizontal === "left" || horizontal === "right") return minOpacity;
      }
      break;
    case "depth":
      break;
    case "height":
      if (isAbove) return minOpacity;
  }
  return 1;
}

function getAnnotationRotation(
  dimension: "width" | "depth" | "height",
  rotationDirection: "cw" | "ccw",
  anchor: [number, number, number],
  { vertical, horizontal }: RelativeCameraPosition,
): [number, number, number] {
  const isAbove = vertical === "above";
  const isClockwise = rotationDirection === "cw";

  switch (dimension) {
    case "width":
      if (isAbove) {
        return isClockwise ? [-Math.PI / 2, 0, 0] : [Math.PI / 2, 0, 0];
      }
      return [0, 0, 0];
    case "depth":
      if (isAbove) {
        return isClockwise
          ? [0, Math.PI, Math.PI / 2]
          : [0, Math.PI, -Math.PI / 2];
      }
      return [0, Math.PI, 0];
    case "height": {
      const rotation: [number, number, number] = [
        0,
        -Math.PI / 2,
        Math.PI / 2,
      ];

      const frontQuadrant = horizontal === "front";
      const backQuadrant = horizontal === "back";
      const rightQuadrant = horizontal === "right";
      const leftQuadrant = horizontal === "left";

      const frontRight = anchor[0] === 1 && anchor[2] === 1;
      const frontLeft = anchor[0] === -1 && anchor[2] === 1;
      const backRight = anchor[0] === 1 && anchor[2] === -1;
      const backLeft = anchor[0] === -1 && anchor[2] === -1;

      if (frontRight) {
        if (frontQuadrant || backQuadrant) rotation[1] = Math.PI / 2;
        if (rightQuadrant || leftQuadrant) rotation[1] = 0;
      } else if (frontLeft) {
        if (frontQuadrant || backQuadrant) rotation[1] = -Math.PI / 2;
        if (rightQuadrant || leftQuadrant) rotation[1] = 0;
      } else if (backRight) {
        if (frontQuadrant || backQuadrant) rotation[1] = Math.PI / 2;
        if (rightQuadrant || leftQuadrant) rotation[1] = Math.PI;
      } else if (backLeft) {
        if (frontQuadrant || backQuadrant) rotation[1] = (3 * Math.PI) / 2;
        if (rightQuadrant || leftQuadrant) rotation[1] = Math.PI;
      }

      return rotation;
    }
  }
}

export default DimensionAnnotation;
