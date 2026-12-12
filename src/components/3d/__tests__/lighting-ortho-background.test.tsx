// @vitest-environment jsdom
/**
 * EBATT-607 — Lighting paints a solid ORTHO_BACKGROUND_COLOR under an orthographic camera
 * instead of drei's env background (a 1 m box that projects to a square). Spec §5 cases 1-6.
 * Harness A (jsdom + @testing-library/react, precedent transparency-probe-register.test.tsx):
 * the layout effects must genuinely run, in React's real commit order.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import React from "react";
import { Color, OrthographicCamera, PerspectiveCamera, Scene, Sphere, Texture, Vector3, type Camera } from "three";

import Lighting, { ENVIRONMENT_HDR_URL } from "@/components/3d/canvas/Lighting";
import { isOrthographic, ORTHO_BACKGROUND_COLOR } from "@/lib/3d/scene-background";

const h = vi.hoisted(() => ({
  state: {} as { scene: Scene; camera: Camera; invalidate: Mock },
  envProps: [] as Array<Record<string, unknown>>,
  texture: null as unknown as Texture,
  envBehaviour: "render" as "render" | "throw" | "suspend",
}));

vi.mock("@react-three/fiber", () => ({
  useThree: (sel: (s: typeof h.state) => unknown) => sel(h.state),
}));

/** Reproduces drei's background semantics exactly (@react-three/drei@10.7.7:core/Environment.js
 *  `setEnvProps` L10-44, `EnvironmentCube` L57-85): a deps-less layout effect that captures the
 *  old background, writes the texture only when `background` is truthy, and restores only then. */
vi.mock("@react-three/drei/core/Environment", async () => {
  const { useLayoutEffect } = await import("react");
  return {
    Environment: (props: Record<string, unknown>): null => {
      // EBATT-BUGFIX-1485: per-test failure modes, thrown before any hook so hook order is stable.
      if (h.envBehaviour === "throw") throw new Error("Could not load potsdamer_platz_1k.hdr: Failed to fetch");
      if (h.envBehaviour === "suspend") throw new Promise<never>(() => undefined);
      h.envProps.push(props);
      useLayoutEffect(() => {
        const target = h.state.scene;
        const old = target.background;
        if (props.background) target.background = h.texture;
        return () => {
          if (props.background) target.background = old;
        };
      });
      return null;
    },
  };
});

/** The two cameras R3F 9.5.0 constructs (events-5a94e5eb.esm.js L15616). */
const orthoCamera = (): Camera => new OrthographicCamera(0, 0, 0, 0, 0.1, 1000);
const perspectiveCamera = (): Camera => new PerspectiveCamera(75, 0, 0.1, 1000);
/** Lighting.tsx `intensity / 2` in engineering mode (no QualityModeProvider). */
const ENGINEERING_ENV_INTENSITY = (Math.PI * 4) / 2;
const SPHERE = new Sphere(new Vector3(), 1);

function setTier(tier: string): void {
  window.history.replaceState(null, "", `/?renderTier=${tier}`);
}

function lastEnvProps(): Record<string, unknown> | undefined {
  return h.envProps[h.envProps.length - 1];
}

function backgroundHex(scene: Scene): string | null {
  const bg = scene.background as Color | null;
  return bg !== null && bg.isColor === true ? bg.getHexString() : null;
}

beforeEach(() => {
  h.state = { scene: new Scene(), camera: perspectiveCamera(), invalidate: vi.fn() };
  h.envProps = [];
  h.texture = new Texture();
  // R3F intrinsics (<spotLight> etc.) render as unknown DOM elements under react-dom.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("EBATT-607 Lighting ortho background", () => {
  it("isOrthographic tells R3F's orthographic camera from its perspective camera", () => {
    expect(isOrthographic(orthoCamera())).toBe(true);
    expect(isOrthographic(perspectiveCamera())).toBe(false);
    expect(ORTHO_BACKGROUND_COLOR).toBe("#020617");
  });

  it("keeps the env texture as the background under a perspective camera", () => {
    render(<Lighting boundingSphere={SPHERE} />);
    expect(lastEnvProps()?.background).toBe(true);
    expect(h.state.scene.background).toBe(h.texture);
  });

  it("paints a solid #020617 under an orthographic camera and keeps env lighting", () => {
    h.state.camera = orthoCamera();
    render(<Lighting boundingSphere={SPHERE} />);
    const props = lastEnvProps();
    expect(props?.background).toBe(false);
    expect(props?.files).toBe(ENVIRONMENT_HDR_URL);
    expect(props?.environmentIntensity).toBe(ENGINEERING_ENV_INTENSITY);
    expect(backgroundHex(h.state.scene)).toBe("020617");
    expect(h.state.invalidate).toHaveBeenCalled();
  });

  it("switches perspective → ortho → perspective → unmount without a stale background", () => {
    const view = render(<Lighting boundingSphere={SPHERE} />);
    expect(h.state.scene.background).toBe(h.texture);

    h.state.camera = orthoCamera();
    view.rerender(<Lighting boundingSphere={SPHERE} />);
    expect(lastEnvProps()?.background).toBe(false);
    expect(backgroundHex(h.state.scene)).toBe("020617");
    expect(h.state.scene.background).not.toBe(h.texture);

    h.state.camera = perspectiveCamera();
    view.rerender(<Lighting boundingSphere={SPHERE} />);
    expect(h.state.scene.background).toBe(h.texture);
    expect((h.state.scene.background as Color).isColor).not.toBe(true);

    view.unmount();
    expect(h.state.scene.background).toBeNull();
  });

  it("leaves the background untouched on the minimal tier (no env)", () => {
    setTier("minimal");
    for (const camera of [perspectiveCamera(), orthoCamera()]) {
      h.state.scene = new Scene();
      h.state.camera = camera;
      render(<Lighting boundingSphere={SPHERE} />);
      expect(h.envProps).toHaveLength(0);
      expect(h.state.scene.background).toBeNull();
      cleanup();
    }
  });

  it("paints the solid colour on the no-shadows tier under ortho", () => {
    setTier("no-shadows");
    h.state.camera = orthoCamera();
    render(<Lighting boundingSphere={SPHERE} />);
    expect(backgroundHex(h.state.scene)).toBe("020617");
  });
});

/** EBATT-BUGFIX-1485: the pinned sha256 of drei-assets@456060a2 hdri/potsdamer_platz_1k.hdr. */
const PINNED_HDR_SHA256 = "7afe4c2f9700ee78c7477c53fa355463d7dda1fdede401432d6b5f9ff0a95696";
const RADIANCE_MAGIC = "#?RADIANCE";

function expectLightsRendered(container: HTMLElement): void {
  // jsdom lowercases the unknown R3F intrinsic tags.
  expect(container.querySelector("ambientlight")).not.toBeNull();
  expect(container.querySelector("spotlight")).not.toBeNull();
  expect(container.querySelector("pointlight")).not.toBeNull();
}

describe("EBATT-BUGFIX-1485 self-hosted, isolated environment HDR", () => {
  beforeEach(() => {
    h.envBehaviour = "render";
  });

  it("passes the self-hosted HDR as files and no preset under tier full", () => {
    render(<Lighting boundingSphere={SPHERE} />);
    const props = lastEnvProps();
    expect(props?.files).toBe(ENVIRONMENT_HDR_URL);
    expect(props !== undefined && "preset" in props).toBe(false);
  });

  it("uses a same-origin URL for the HDR", () => {
    expect(ENVIRONMENT_HDR_URL.startsWith("/")).toBe(true);
    expect(ENVIRONMENT_HDR_URL.startsWith("//")).toBe(false);
    expect(ENVIRONMENT_HDR_URL).not.toContain("githack");
    expect(ENVIRONMENT_HDR_URL).not.toContain("githubusercontent");
  });

  it("ships the pinned Radiance HDR under public/", () => {
    const path = join(process.cwd(), "public", ENVIRONMENT_HDR_URL.slice(1));
    expect(existsSync(path)).toBe(true);
    const bytes = readFileSync(path);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(PINNED_HDR_SHA256);
    expect(bytes.subarray(0, RADIANCE_MAGIC.length).toString("latin1")).toBe(RADIANCE_MAGIC);
  });

  it("keeps the lights and logs one structured warning when the env load throws", () => {
    h.envBehaviour = "throw";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let container: HTMLElement | undefined;
    expect(() => {
      container = render(<Lighting boundingSphere={SPHERE} />).container;
    }).not.toThrow();
    expectLightsRendered(container as HTMLElement);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string).event).toBe("scene_environment_load_failed");
  });

  it("renders the lights while the env suspends (the env has its own Suspense)", () => {
    h.envBehaviour = "suspend";
    const { container } = render(<Lighting boundingSphere={SPHERE} />);
    expectLightsRendered(container);
  });

  it("does not pass a drei preset prop in Lighting.tsx", () => {
    const source = readFileSync(join(process.cwd(), "src/components/3d/canvas/Lighting.tsx"), "utf-8");
    expect(source).not.toMatch(/preset=\{?["']/);
  });
});
