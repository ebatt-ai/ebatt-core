"use client";

import { useContext } from "react";
import {
  ProjectCtx,
  type ProjectContextValue,
} from "@/contexts/ProjectContextProvider";
import type { ProjectContext } from "@/lib/project-context/types";

/**
 * Full project context — throws if used outside ProjectContextProvider.
 */
export function useProjectContext(): ProjectContextValue {
  const ctx = useContext(ProjectCtx);
  if (!ctx) {
    throw new Error(
      "useProjectContext must be used within <ProjectContextProvider>",
    );
  }
  return ctx;
}

/**
 * Read-only convenience — returns the active project or null.
 *
 * This variant is null-safe even when rendered OUTSIDE a
 * `<ProjectContextProvider>` (e.g. the legacy `/tools/ieee485-sizing` route
 * that the EBATT-214 Sprint 5 calculator auto-save wiring depends on).
 * Use this instead of the throwing `useProjectContext()` when you only need
 * to check whether an active project exists.
 */
export function useActiveProject(): ProjectContext | null {
  const ctx = useContext(ProjectCtx);
  return ctx?.project ?? null;
}
