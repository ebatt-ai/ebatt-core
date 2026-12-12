"use client";

/**
 * EBATT-560 (#1234): opening an owned project page makes it the active project, so the
 * header chip and every top-nav tool (Search, Design Studio, Assistant) bind to it.
 *
 * Rendered only by ProjectPageClient, which renders only after ./layout.tsx's ownership gate
 * (src/app/projects/[id]/load-owned-project.ts). A missing or foreign id is a 404 before this
 * component exists, so the previously active project stays active.
 *
 * Activates on ARRIVAL (a projectId it has not seen), not whenever the provider's project
 * changes, so a chip switch made while this page is open is not taken back. Goes through the
 * provider's activate(); never writes sessionStorage itself. useContext, not useProjectContext,
 * so page tests rendered without a provider get null (ProjectNavChip.tsx precedent).
 */
import { useContext, useEffect, useRef } from "react";
import { ProjectCtx } from "@/contexts/ProjectContextProvider";

export default function ActivateProjectOnView({ projectId }: { projectId: string }): null {
  const ctx = useContext(ProjectCtx);
  const arrivedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!ctx || arrivedFor.current === projectId) return;
    arrivedFor.current = projectId;
    // Already this project with nothing in flight: no request. While a GET is in flight it
    // may be for another project, so ask again; the provider keeps the latest call.
    if (ctx.project?.id === projectId && ctx.status !== "loading") return;
    // A thrown request leaves the provider as it was; the page itself is unaffected.
    ctx.activate(projectId).catch(() => undefined);
  }, [ctx, projectId]);

  return null;
}
