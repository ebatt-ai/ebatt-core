import { describe, it, expect } from "vitest";
import { Group, Matrix4, Object3D, Quaternion, Vector3 } from "three";

import {
  CAPTION_SCALE,
  computeBillboardLabelQuaternion,
  getCaptionStackOffset,
  getLabelLocalPosition,
  LABEL_LINE_EPSILON,
  LINE_BOX,
} from "../Label";
import { type Dimension } from "../DimensionAnnotation";

const WORLD_UP = new Vector3(0, 1, 0);

// Non-trivial parent world transform (cabinet yaw × DimensionAnnotation-Group
// rotation collapse into one arbitrary rotation+translation) so the tests
// exercise the parent⁻¹ · world decomposition, not just identity parents.
const PARENT_ROTATION: [number, number, number] = [0.3, 0.7, -0.4];
const PARENT_POSITION = new Vector3(1.2, 0.5, -0.8);
const TEXT_LOCAL = new Vector3(0, 0.05, 0);

// 8 representative cameras: front/back/left/right × above/below.
const CAMERA_DIRS: Vector3[] = [];
for (const sx of [-1, 1]) {
  for (const sz of [-1, 1]) {
    for (const sy of [-1, 1]) {
      CAMERA_DIRS.push(new Vector3(sx, sy * 1.5, sz));
    }
  }
}

/**
 * Build a parent → text scene graph, apply the billboard local quaternion the
 * helper resolves for `cameraWorldPos`, and report where the text-local basis
 * vectors land in world space (plus the text's world position).
 */
function resolveWorldBasis(cameraWorldPos: Vector3): {
  ex: Vector3;
  ey: Vector3;
  ez: Vector3;
  textWorldPos: Vector3;
} {
  const parent = new Group();
  parent.position.copy(PARENT_POSITION);
  parent.rotation.set(...PARENT_ROTATION);
  const text = new Object3D();
  text.position.copy(TEXT_LOCAL);
  parent.add(text);
  parent.updateMatrixWorld(true);

  const textWorldPos = text.getWorldPosition(new Vector3());
  const local = computeBillboardLabelQuaternion(
    textWorldPos,
    parent.matrixWorld,
    cameraWorldPos,
  );
  text.quaternion.copy(local);
  parent.updateMatrixWorld(true);

  return {
    ex: new Vector3(1, 0, 0).transformDirection(text.matrixWorld),
    ey: new Vector3(0, 1, 0).transformDirection(text.matrixWorld),
    ez: new Vector3(0, 0, 1).transformDirection(text.matrixWorld),
    textWorldPos,
  };
}

function basisDeterminant(ex: Vector3, ey: Vector3, ez: Vector3): number {
  return ex.dot(new Vector3().crossVectors(ey, ez));
}

// A camera world position offset from the text along `dir`.
function cameraFor(dir: Vector3, textWorldPos: Vector3): Vector3 {
  return textWorldPos.clone().add(dir.clone().normalize().multiplyScalar(3));
}

describe("computeBillboardLabelQuaternion — never mirrored (#343)", () => {
  it("world basis [right, up, normal] is right-handed (det > 0.999) for all 8 quadrant cameras", () => {
    for (const dir of CAMERA_DIRS) {
      // First pass to learn the text world position, then aim the camera.
      const { textWorldPos } = resolveWorldBasis(new Vector3(0, 5, 0));
      const cameraWorldPos = cameraFor(dir, textWorldPos);
      const { ex, ey, ez } = resolveWorldBasis(cameraWorldPos);
      expect(basisDeterminant(ex, ey, ez)).toBeGreaterThan(0.999);
    }
  });
});

describe("computeBillboardLabelQuaternion — faces the camera (#343)", () => {
  it("glyph world +Z points toward the camera (dot > 0.999) for all 8 quadrant cameras", () => {
    for (const dir of CAMERA_DIRS) {
      const { textWorldPos } = resolveWorldBasis(new Vector3(0, 5, 0));
      const cameraWorldPos = cameraFor(dir, textWorldPos);
      const { ez, textWorldPos: tp } = resolveWorldBasis(cameraWorldPos);
      const toCamera = cameraWorldPos.clone().sub(tp).normalize();
      expect(ez.dot(toCamera)).toBeGreaterThan(0.999);
    }
  });
});

describe("computeBillboardLabelQuaternion — upright (#343)", () => {
  it("glyph world +Y has positive dot with world-up for non-top-down cameras", () => {
    for (const dir of CAMERA_DIRS) {
      const { textWorldPos } = resolveWorldBasis(new Vector3(0, 5, 0));
      const cameraWorldPos = cameraFor(dir, textWorldPos);
      const { ey } = resolveWorldBasis(cameraWorldPos);
      expect(ey.dot(WORLD_UP)).toBeGreaterThan(0);
    }
  });
});

describe("computeBillboardLabelQuaternion — purity", () => {
  it("does not mutate its parentWorldMatrix or input vectors", () => {
    const textWorldPos = new Vector3(0.4, 1.1, -0.2);
    const cameraWorldPos = new Vector3(3, 2, 1);
    const worldUp = new Vector3(0, 1, 0);
    const parentWorldMatrix = new Matrix4().makeRotationY(0.6);

    const textBefore = textWorldPos.clone();
    const cameraBefore = cameraWorldPos.clone();
    const upBefore = worldUp.clone();
    const matrixBefore = parentWorldMatrix.clone();

    const out = new Quaternion();
    const result = computeBillboardLabelQuaternion(
      textWorldPos,
      parentWorldMatrix,
      cameraWorldPos,
      worldUp,
      out,
    );

    expect(result).toBe(out); // writes & returns the provided out
    expect(textWorldPos.equals(textBefore)).toBe(true);
    expect(cameraWorldPos.equals(cameraBefore)).toBe(true);
    expect(worldUp.equals(upBefore)).toBe(true);
    expect(parentWorldMatrix.equals(matrixBefore)).toBe(true);
  });
});

// --- Sprint 2: label offset hugs the dimension line (de-float, #343) ---

const DIMENSIONS: Dimension[] = ["width", "depth", "height"];

// Dimension-bar midpoint in label-local space, mirroring Lines.getLinePoints:
// (0, 0, offset) for height, (0, offset, 0) for width/depth.
function lineMidpoint(dim: Dimension, offset: number): [number, number, number] {
  return dim === "height" ? [0, 0, offset] : [0, offset, 0];
}

function distance(
  a: [number, number, number],
  b: [number, number, number],
): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Consumer fixtures (verified): Batteries BATTERY_DIM_DEFAULTS and
// ClearanceAnnotations props drive (offset, textSize).
const BATTERY = { offset: 0.05, textSize: 0.03 };
const CLEARANCE = { offset: 0.08, textSize: 0.06 };

describe("getLabelLocalPosition — value text hugs its line (#343)", () => {
  it("sits within textSize of the line midpoint for battery and clearance fixtures", () => {
    for (const { offset, textSize } of [BATTERY, CLEARANCE]) {
      for (const dim of DIMENSIONS) {
        const pos = getLabelLocalPosition(dim, offset, textSize, +1);
        const d = distance(pos, lineMidpoint(dim, offset));
        expect(d).toBeLessThanOrEqual(textSize);
      }
    }
  });

  it("LABEL_LINE_EPSILON is a small constant ≤ the smallest fixture textSize", () => {
    expect(LABEL_LINE_EPSILON).toBeGreaterThan(0);
    expect(LABEL_LINE_EPSILON).toBeLessThanOrEqual(BATTERY.textSize);
  });
});

describe("getLabelLocalPosition — size-independent (#343)", () => {
  it("distance-from-line depends only on textSize, not on the line offset / block size", () => {
    const textSize = 0.03;
    for (const dim of DIMENSIONS) {
      const dSmall = distance(
        getLabelLocalPosition(dim, 0.05, textSize, +1),
        lineMidpoint(dim, 0.05),
      );
      const dLarge = distance(
        getLabelLocalPosition(dim, 0.5, textSize, +1),
        lineMidpoint(dim, 0.5),
      );
      expect(dLarge).toBeCloseTo(dSmall, 12);
      expect(dSmall).toBeCloseTo(textSize * 0.55, 12);
    }
  });
});

describe("getLabelLocalPosition — de-floats vs old push (#343)", () => {
  it("new gap is strictly smaller than the prior textSize/2 + 0.01 push", () => {
    for (const { offset, textSize } of [BATTERY, CLEARANCE]) {
      for (const dim of DIMENSIONS) {
        const newGap = distance(
          getLabelLocalPosition(dim, offset, textSize, +1),
          lineMidpoint(dim, offset),
        );
        const oldPush = textSize / 2 + 0.01;
        expect(newGap).toBeLessThan(oldPush);
      }
    }
  });
});

describe("getLabelLocalPosition — value and descriptor on opposite sides (#343)", () => {
  it("the +1 and -1 signs place the two texts on opposite sides of the line", () => {
    const { offset, textSize } = BATTERY;
    for (const dim of DIMENSIONS) {
      const axis = dim === "height" ? 2 : 1;
      const value = getLabelLocalPosition(dim, offset, textSize, +1);
      const descriptor = getLabelLocalPosition(dim, offset, textSize * 0.8, -1);
      const valueGap = value[axis] - offset;
      const descriptorGap = descriptor[axis] - offset;
      expect(Math.sign(valueGap)).toBe(1);
      expect(Math.sign(descriptorGap)).toBe(-1);
    }
  });
});

// EBATT-602 Test 16: front/level cabinet rotations from getAnnotationRotation
// (DimensionAnnotation.tsx). `height` uses every front-level output, a superset
// of the spec's single [0, 3π/2, π/2].
const STACK_ROTATIONS: Record<Dimension, [number, number, number][]> = {
  width: [[0, 0, 0]],
  depth: [[0, Math.PI, 0]],
  height: [
    [0, (3 * Math.PI) / 2, Math.PI / 2],
    [0, Math.PI / 2, Math.PI / 2],
    [0, 0, Math.PI / 2],
    [0, -Math.PI / 2, Math.PI / 2],
  ],
};
const [STACK_OFFSET, STACK_TEXT_SIZE] = [0.2, 0.05];
const STACK_CAMERAS: Vector3[] = [
  new Vector3(0, 0.2, 6),
  new Vector3(6, 0.2, 0),
  new Vector3(4, 4, 4),
  ...CAMERA_DIRS.map((d) => d.clone().normalize().multiplyScalar(6)),
];

describe("Label value+caption stack (EBATT-602 D3)", () => {
  it("should stack the caption a full line pitch above its value in every camera's screen frame", () => {
    const minUp = (LINE_BOX * STACK_TEXT_SIZE * (1 + CAPTION_SCALE)) / 2;
    const maxRight = 0.1 * STACK_TEXT_SIZE;
    for (const dim of Object.keys(STACK_ROTATIONS) as Dimension[]) {
      for (const rotation of STACK_ROTATIONS[dim]) {
        for (const cam of STACK_CAMERAS) {
          const parent = new Group();
          parent.rotation.set(...rotation);
          parent.updateMatrixWorld(true);
          const stack = new Object3D();
          stack.position.set(
            ...getLabelLocalPosition(dim, STACK_OFFSET, STACK_TEXT_SIZE, +1),
          );
          parent.add(stack);
          parent.updateMatrixWorld(true);
          const stackWorld = stack.getWorldPosition(new Vector3());
          computeBillboardLabelQuaternion(
            stackWorld,
            parent.matrixWorld,
            cam,
            undefined,
            stack.quaternion,
          );
          const caption = new Object3D();
          caption.position.set(0, getCaptionStackOffset(STACK_TEXT_SIZE), 0);
          stack.add(caption);
          parent.updateMatrixWorld(true);
          const delta = caption.getWorldPosition(new Vector3()).sub(stackWorld);
          const [right, up] = [new Vector3(), new Vector3()];
          new Matrix4()
            .lookAt(cam, new Vector3(), WORLD_UP)
            .extractBasis(right, up, new Vector3());
          expect(delta.dot(up)).toBeGreaterThanOrEqual(minUp);
          expect(Math.abs(delta.dot(right))).toBeLessThanOrEqual(maxRight);
        }
      }
    }
  });

  it("should keep the caption offset at or above the line-box sum for every text size", () => {
    expect(CAPTION_SCALE).toBe(0.8);
    for (const ts of [0.03, 0.05, 0.1]) {
      expect(getCaptionStackOffset(ts)).toBeGreaterThanOrEqual(
        (LINE_BOX * ts * (1 + CAPTION_SCALE)) / 2 + 0.1 * ts - 1e-12,
      );
    }
  });
});
