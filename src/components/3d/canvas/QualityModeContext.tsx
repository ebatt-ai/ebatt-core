"use client";

/**
 * Quality-mode context (EBATT-308 Sprint 3, spec §4.3).
 *
 * R3F's Canvas is a separate reconciler root: providers OUTSIDE <Canvas>
 * are not visible inside. Sprint 5 therefore mounts the provider INSIDE
 * Canvas, wrapping <World>.
 *
 * Deliberate divergence from annotations/context.ts (useSharedSpring
 * throws when unprovided): useQualityMode must NOT throw — the unprovided
 * "engineering" default IS the Sprint-4 invariance contract (consumers
 * without a provider take the resolveMaterialProps identity path and
 * render exactly today's tree).
 */
import {
  createContext,
  useContext,
  type ReactElement,
  type ReactNode,
} from "react";

import { DEFAULT_QUALITY_MODE, type QualityMode } from "@/lib/3d/quality-mode";

export const QualityModeContext =
  createContext<QualityMode>(DEFAULT_QUALITY_MODE);

export function useQualityMode(): QualityMode {
  return useContext(QualityModeContext);
}

export function QualityModeProvider(props: {
  mode: QualityMode;
  children: ReactNode;
}): ReactElement {
  return (
    <QualityModeContext.Provider value={props.mode}>
      {props.children}
    </QualityModeContext.Provider>
  );
}
