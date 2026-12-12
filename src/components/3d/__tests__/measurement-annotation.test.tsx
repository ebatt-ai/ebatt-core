import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";
import { Quaternion } from "three";

// MeasurementAnnotation's ONLY hooks are its two useMemos (spec §4.2 — keep it
// that way; this mock is the test's whole react surface). Calling the component
// as a plain function outside a renderer works once useMemo runs its factory
// eagerly; every other React API comes from the real module via spread.
// (Harness precedent: stage-annotation-gating.test.tsx:9-18.)
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useMemo: <T,>(factory: () => T) => factory(),
  };
});

import MeasurementAnnotation from "../annotations/MeasurementAnnotation";
import DimensionAnnotation from "../annotations/DimensionAnnotation";
import {
  MEASURE_COLOR,
  MEASURE_LINE_OFFSET_M,
  MEASURE_TEXT_SIZE,
  segmentFrame,
  type Measurement,
} from "@/lib/3d/measurement";

type Vec3 = [number, number, number];

// a→b is the 1-2-2 triple: length exactly 3, non-axis-aligned so the general
// setFromUnitVectors quaternion path is exercised; midpoint [0.5, 1, 1].
const A: Vec3 = [0, 0, 0];
const B: Vec3 = [1, 2, 2];
const measurement: Measurement = { id: "M1", a: A, b: B };

// Recursive element collector (open-rack.test.tsx idiom): the endpoint meshes
// come from a keyed .map() array, so flatten the whole returned tree.
function collectElements(node: React.ReactNode, type: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    if (child.type === type) out.push(child);
    out.push(
      ...collectElements(
        (child.props as { children?: React.ReactNode }).children,
        type,
      ),
    );
  }
  return out;
}

function render(armed: boolean, onDelete: (id: string) => void): ReactElement {
  return MeasurementAnnotation({ measurement, armed, onDelete }) as ReactElement;
}

describe("MeasurementAnnotation (EBATT-310 Sprint 2, spec §4.2)", () => {
  it("T7: root group named Measurement-M1 sits at the segmentFrame midpoint with the segmentFrame quaternion", () => {
    const element = render(false, vi.fn());
    expect(element.type).toBe("group");
    const props = element.props as {
      name: string;
      position: Vec3;
      quaternion: Quaternion;
    };
    expect(props.name).toBe("Measurement-M1");
    const frame = segmentFrame(A, B);
    expect(props.position).toEqual(frame.midpoint);
    expect(props.quaternion).toBeInstanceOf(Quaternion);
    expect(props.quaternion.equals(new Quaternion(...frame.quaternion))).toBe(
      true,
    );
  });

  it("T8: the DimensionAnnotation child carries the 11-prop explicit-prop contract (EBATT-293 discipline)", () => {
    const annotations = collectElements(
      render(false, vi.fn()),
      DimensionAnnotation,
    );
    expect(annotations).toHaveLength(1);
    const props = annotations[0].props as Record<string, unknown>;
    expect(props.dimension).toBe("width");
    expect(props.objectCenter).toEqual([0, 0, 0]);
    expect(props.objectSize).toEqual([3, 0, 0]);
    expect(props.autoHide).toBe(false);
    expect(props.extensionLines).toBe(false);
    expect(props.arrows).toBe(true);
    expect(props.lineOffset).toBe(MEASURE_LINE_OFFSET_M);
    expect(props.label).toBe("M1");
    expect(props.color).toBe(MEASURE_COLOR);
    expect(props.textSize).toBe(MEASURE_TEXT_SIZE);
    expect(props.lineThickness).toBe(2);
  });

  it("T9: two MeasurementEndpoint-M1 meshes at local ±lengthM/2; armed onClick stops propagation then deletes; disarmed onClick undefined", () => {
    const onDelete = vi.fn();
    const meshes = collectElements(render(true, onDelete), "mesh");
    expect(meshes).toHaveLength(2);
    const shapes = meshes.map(
      (m) =>
        m.props as {
          name: string;
          position: Vec3;
          onClick?: (e: { stopPropagation: () => void }) => void;
        },
    );
    expect(shapes.map((s) => s.name)).toEqual([
      "MeasurementEndpoint-M1",
      "MeasurementEndpoint-M1",
    ]);
    expect(shapes.map((s) => s.position)).toEqual([
      [-1.5, 0, 0],
      [1.5, 0, 0],
    ]);
    for (const s of shapes) {
      expect(typeof s.onClick).toBe("function");
      const stopPropagation = vi.fn();
      s.onClick?.({ stopPropagation });
      expect(stopPropagation).toHaveBeenCalledTimes(1);
    }
    expect(onDelete).toHaveBeenCalledTimes(2);
    expect(onDelete).toHaveBeenNthCalledWith(1, "M1");
    expect(onDelete).toHaveBeenNthCalledWith(2, "M1");

    for (const mesh of collectElements(render(false, vi.fn()), "mesh")) {
      expect((mesh.props as { onClick?: unknown }).onClick).toBeUndefined();
    }
  });

  it("T10: a zero-length measurement (a === b) renders nothing (returns null)", () => {
    const result = MeasurementAnnotation({
      measurement: { id: "M1", a: [0, 0, 0], b: [0, 0, 0] },
      armed: true,
      onDelete: vi.fn(),
    });
    expect(result).toBeNull();
  });
});
