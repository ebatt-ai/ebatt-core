"use client";

import { ContactShadows } from "@react-three/drei/core/ContactShadows";
import { useThree } from "@react-three/fiber";

import {
  applyTier,
  readRenderCostTier,
  resolveRenderCostSettings,
} from "@/lib/3d/render-cost-tier";

import { useQualityMode } from "./QualityModeContext";

const SHADOW_OPACITY = 0.75;
const SHADOW_RESOLUTION = 256;
const PRESENTATION_SHADOW_OPACITY = 0.85;
const PRESENTATION_SHADOW_RESOLUTION = 512;

export default function Shadows({
  width,
}: {
  width: number;
}): React.ReactElement {
  const x = useThree();
  const presentation = useQualityMode() === "presentation";

  // EBATT-387 Sprint 2: under tier "full" (the default) settings.shadows is
  // true and resolution defers to the quality-mode value, so both lines below
  // reduce to exactly what they were before.
  const tier = readRenderCostTier();
  const settings = resolveRenderCostSettings(tier);
  const qmResolution = presentation
    ? PRESENTATION_SHADOW_RESOLUTION
    : SHADOW_RESOLUTION;
  const resolution = applyTier<number | null>(
    tier,
    qmResolution,
    settings.contactShadowResolution,
  );

  x.gl.shadowMap.enabled = settings.shadows;
  x.gl.shadowMap.autoUpdate = false;
  x.gl.shadowMap.needsUpdate = true;

  // A tier that omits contact shadows unmounts the element entirely.
  if (resolution === null) return <></>;

  // key remount (plan D3): drei recreates ContactShadows targets via
  // useMemo([resolution, …]) but never disposes them; a fresh mount makes
  // re-accumulation (frames=100) deterministic in both toggle directions.
  // The tier joins the key for the same reason the quality mode is in it.
  return (
    <ContactShadows
      key={`${presentation ? "presentation" : "engineering"}-${tier}`}
      smooth={true}
      opacity={presentation ? PRESENTATION_SHADOW_OPACITY : SHADOW_OPACITY}
      scale={width * 4}
      blur={1}
      far={width * 5}
      resolution={resolution}
      color="#000000"
      frames={100}
    />
  );
}
