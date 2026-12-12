"use client";

import { Environment } from "@react-three/drei/core/Environment";
import { useThree } from "@react-three/fiber";
import { Component, Suspense, useLayoutEffect } from "react";
import { type Sphere } from "three";

import {
  applyTier,
  readRenderCostTier,
  resolveRenderCostSettings,
} from "@/lib/3d/render-cost-tier";
import { applyOrthoBackground, isOrthographic } from "@/lib/3d/scene-background";

import { useQualityMode } from "./QualityModeContext";

const intensity = Math.PI * 4;
const PRESENTATION_ENV_BOOST = 1.25;
const SHADOW_MAP_SIZE = 1024;
const PRESENTATION_SHADOW_MAP_SIZE = 2048;

const presets = {
  rembrandt: {
    main: [1, 2, 1],
    fill: [-2, -0.5, -2],
  },
  portrait: {
    main: [-1, 2, 0.5],
    fill: [-1, 0.5, -1.5],
  },
  upfront: {
    main: [0, 2, 1],
    fill: [-1, 0.5, -1.5],
  },
  soft: {
    main: [-2, 4, 4],
    fill: [-1, 0.5, -1.5],
  },
};

const preset = "portrait";

/** CC0 "Potsdamer Platz" (Poly Haven) as redistributed by pmndrs/drei-assets@456060a2 — the same
 *  image drei's `city` preset fetched from raw.githack.com, self-hosted under public/ per #1485 so
 *  the env map is same-origin. */
export const ENVIRONMENT_HDR_URL = "/hdri/potsdamer_platz_1k.hdr";

/** #1485: isolates the env map. While the HDR downloads only this subtree suspends, and a failed
 *  load renders null (one structured warning) so the scene keeps its ambient/spot/point lights
 *  instead of tripping World's CanvasErrorBoundary. */
class EnvironmentBoundary extends Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.warn(
      JSON.stringify({
        event: "scene_environment_load_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

  render(): React.ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** EBATT-607: env background only under perspective. Ortho keeps env lighting and paints a solid
 *  colour; tiers without the env (environment: false) are untouched. Returns whether the live
 *  R3F camera is orthographic. */
function useOrthoBackground(environment: boolean): boolean {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const ortho = useThree((s) => isOrthographic(s.camera));
  const solidBackground = environment && ortho;
  useLayoutEffect(() => {
    if (!solidBackground) return;
    const restore = applyOrthoBackground(scene);
    invalidate();
    return restore;
  }, [solidBackground, scene, invalidate]);
  return ortho;
}

export default function Lighting({
  boundingSphere,
}: {
  boundingSphere: Sphere;
}): React.ReactElement {
  const radius = boundingSphere.radius;
  const presentation = useQualityMode() === "presentation";

  // EBATT-387 Sprint 2: under tier "full" (the default) settings.shadows is
  // true, settings.environment is true and shadowMapSize defers to the
  // quality-mode value, so every expression below reduces to what it was.
  const tier = readRenderCostTier();
  const settings = resolveRenderCostSettings(tier);
  const ortho = useOrthoBackground(settings.environment);
  const qmShadowMapSize = presentation
    ? PRESENTATION_SHADOW_MAP_SIZE
    : SHADOW_MAP_SIZE;
  const shadowMapSize = applyTier(
    tier,
    qmShadowMapSize,
    settings.shadowMapSize,
  );

  return (
    <>
      {settings.environment && (
        <EnvironmentBoundary>
          <Suspense fallback={null}>
            <Environment
              background={!ortho}
              backgroundBlurriness={1}
              backgroundIntensity={1}
              backgroundRotation={[0, Math.PI / 2, 0]}
              environmentIntensity={
                presentation ? (intensity / 2) * PRESENTATION_ENV_BOOST : intensity / 2
              }
              environmentRotation={[0, Math.PI / 2, 0]}
              files={ENVIRONMENT_HDR_URL}
            />
          </Suspense>
        </EnvironmentBoundary>
      )}
      <ambientLight intensity={intensity / 3} />
      {/* key remount (plan D2): three r175 allocates a shadow map only while shadow.map
          is null — never resizes on mapSize change; unmount disposes light + shadow. */}
      <spotLight
        key={`${presentation ? "presentation" : "engineering"}-${tier}`}
        penumbra={1}
        angle={Math.PI / 4}
        position={[
          presets[preset].main[0] * radius,
          presets[preset].main[1] * radius,
          presets[preset].main[2] * radius,
        ]}
        intensity={intensity * 2 * radius}
        castShadow={settings.shadows}
        shadow-bias={0.0001}
        shadow-normalBias={0}
        // The settings.shadows guard is deliberate: the reduced tiers carry
        // shadowMapSize 0 (a spec-pinned literal) and a 0-sized shadow map must
        // never reach three.js. With castShadow false three allocates nothing,
        // so the fallback is inert — the guard just keeps it a sane value.
        shadow-mapSize={settings.shadows ? shadowMapSize : qmShadowMapSize}
        shadow-camera-near={0.1}
        shadow-camera-far={10}
      />
      <pointLight
        position={[
          presets[preset].fill[0] * radius,
          presets[preset].fill[1] * radius,
          presets[preset].fill[2] * radius,
        ]}
        intensity={intensity * radius}
      />
    </>
  );
}
