// @vitest-environment jsdom
/**
 * EBATT-247 Sprint 3 — useWallPlacement arm/disarm, camera suspension, and
 * structural click glue.
 *
 * R3F intrinsics (<group>/<mesh>) are never mounted into jsdom: a host
 * component calls the hook, captures the returned element, and renders null;
 * structure is asserted by traversing the captured React element (same
 * approach as vent-port-marker.test.tsx). useThree is mocked per the
 * controls-shift-drag.test.tsx precedent.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { Children, isValidElement, type ReactElement } from "react";

let mockControls: { enabled: boolean };
const mockInvalidate = vi.fn();

vi.mock("@react-three/fiber", () => ({
  useThree: () => ({
    controls: mockControls,
    invalidate: mockInvalidate,
  }),
}));

import { useWallPlacement } from "@/hooks/useWallPlacement";
import { worldHitToPort, type Room3D } from "@/lib/3d/vent-port-geometry";
import type { PortType } from "@/lib/h2-visualization/types";

// Non-square room so axis mixups fail loudly (matches the world test fixture).
const room: Room3D = { length: 10, width: 6, height: 3 };

let captured: ReactElement | null = null;
const onPlace = vi.fn();
const nextId = vi.fn(() => "port-1");

function Host({
  mode,
  hostRoom = room,
}: {
  mode: PortType | null;
  hostRoom?: Room3D | null;
}): null {
  captured = useWallPlacement(hostRoom, mode, onPlace, nextId);
  return null;
}

function getChildren(element: ReactElement): ReactElement[] {
  return Children.toArray(
    (element.props as { children: React.ReactNode }).children,
  ).filter((child): child is ReactElement => isValidElement(child));
}

function getMeshes(group: ReactElement): ReactElement[] {
  return getChildren(group).filter((c) => c.type === "mesh");
}

describe("useWallPlacement (EBATT-247 Sprint 3)", () => {
  beforeEach(() => {
    mockControls = { enabled: true };
    captured = null;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("T1: disarmed (mode or room null) returns null and leaves controls enabled", () => {
    render(<Host mode={null} />);
    expect(captured).toBeNull();
    expect(mockControls.enabled).toBe(true);

    render(<Host mode="inlet" hostRoom={null} />);
    expect(captured).toBeNull();
    expect(mockControls.enabled).toBe(true);
  });

  it("T2: armed renders 4 opacity-0 pick-planes and suspends the camera", () => {
    render(<Host mode="inlet" />);

    expect(mockControls.enabled).toBe(false);
    expect(captured).not.toBeNull();
    expect((captured!.props as { name: string }).name).toBe(
      "VentPortPickPlanes",
    );

    const meshes = getMeshes(captured!);
    expect(meshes).toHaveLength(4);
    for (const mesh of meshes) {
      const children = getChildren(mesh);
      expect(children.some((c) => c.type === "planeGeometry")).toBe(true);
      const material = children.find((c) => c.type === "meshBasicMaterial");
      if (!material) throw new Error("meshBasicMaterial not found");
      const props = material.props as {
        transparent: boolean;
        opacity: number;
        depthWrite: boolean;
      };
      expect(props.transparent).toBe(true);
      expect(props.opacity).toBe(0);
      expect(props.depthWrite).toBe(false);
      // Invisible by material, never by visible={false} (kills raycast).
      expect((mesh.props as { visible?: boolean }).visible).toBeUndefined();
    }
  });

  it("T3: disarm and unmount-while-armed both restore controls.enabled", () => {
    const { rerender } = render(<Host mode="outlet" />);
    expect(mockControls.enabled).toBe(false);

    rerender(<Host mode={null} />);
    expect(mockControls.enabled).toBe(true);
    expect(captured).toBeNull();

    const { unmount } = render(<Host mode="outlet" />);
    expect(mockControls.enabled).toBe(false);
    unmount();
    expect(mockControls.enabled).toBe(true);
  });

  it("T4: a pick-plane click stops propagation and places a worldHitToPort port", () => {
    render(<Host mode="inlet" />);

    // North wall plane sits at z = -width/2.
    const north = getMeshes(captured!).find(
      (m) =>
        (m.props as { position: [number, number, number] }).position[2] ===
        -room.width / 2,
    );
    if (!north) throw new Error("North pick-plane not found");

    const onClick = (north.props as { onClick: (e: unknown) => void }).onClick;
    expect(typeof onClick).toBe("function");

    const stopPropagation = vi.fn();
    const point = { x: 2, y: 1.2, z: -room.width / 2 };
    onClick({ point, stopPropagation });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace).toHaveBeenCalledWith(
      worldHitToPort(point, "north", room, "inlet", "port-1"),
    );
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
  });
});
