"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";

import {
  readPanels,
  TRANSPARENCY_PROBE_QUERY_PARAM,
  TRANSPARENCY_PROBE_VERSION,
  TRANSPARENCY_PROBE_WINDOW_KEY,
  type TransparencyProbeHandle,
} from "@/lib/3d/transparency-probe";

/**
 * Transparency probe host (EBATT-385 Sprint 2, spec §4.3). Inert unless the
 * page URL carries `?transparencyProbe=1`; counts the frames the demand loop
 * renders and exposes the Sprint-1 panel registry as a live view.
 */
export default function TransparencyProbe(): null {
  const { gl } = useThree();
  const handleRef = useRef<TransparencyProbeHandle | null>(null);

  useEffect(() => {
    // Client-only arming — no SSR read of location (FpsProbe.tsx:48-53).
    const armed =
      new URLSearchParams(window.location.search).get(
        TRANSPARENCY_PROBE_QUERY_PARAM,
      ) === "1";
    if (!armed) return;

    // Mutated in place — Playwright polls this same object. `panels()`
    // delegates on every call so the read is live, never an install-time copy
    // (spec §4.2). NOTE: <Canvas key={cameraType}> (BatterySceneCanvas.tsx:201)
    // remounts the whole tree, so `renders` restarts at 0 and this key is
    // deleted then reinstalled — a Sprint-3 interpretation caveat for W2/W5.
    const handle: TransparencyProbeHandle = {
      version: TRANSPARENCY_PROBE_VERSION,
      armed: true,
      renders: 0,
      glFrames: 0,
      panels: () => readPanels(),
    };
    handleRef.current = handle;
    const w = window as unknown as Record<
      string,
      TransparencyProbeHandle | undefined
    >;
    w[TRANSPARENCY_PROBE_WINDOW_KEY] = handle;

    return (): void => {
      delete w[TRANSPARENCY_PROBE_WINDOW_KEY];
      handleRef.current = null;
    };
  }, []);

  useFrame((): void => {
    const h = handleRef.current;
    if (!h) return;
    // Count only. NO invalidate(): FpsProbe self-drives the demand frameloop
    // (FpsProbe.tsx:71,136), and doing that here would manufacture the very
    // frames this probe exists to count, making "renders between walk-through
    // exit and F1" unobservable (spec §5.1 row 4). No gl.info.autoReset or
    // info.reset() either (FpsProbe.tsx:66,114) — those are FpsProbe's to own.
    // `render.frame` survives WebGLInfo.reset(); the defensive read keeps an
    // unreadable counter from breaking the probe.
    h.renders += 1;
    h.glFrames = gl.info?.render?.frame ?? -1;
  });

  return null;
}
