"use client";

/**
 * ProjectNavChip — top-nav specialisation of ProjectSwitcher.
 * Desktop-only (hidden on mobile via Tailwind).
 *
 * When the ProjectContext provider is idle with no active project the chip's
 * behaviour depends on the `authed` prop (EBATT-321 Sprint 3):
 *  - anonymous / provider-idle (`authed === false`): renders nothing (keeps
 *    the header layout clean for unauthenticated + fresh-session users);
 *  - authenticated but no active project (`authed === true`): offers a
 *    desktop-only "Pick a project" affordance linking to the library.
 * Mobile users reach the library via the existing Header "/projects" Link.
 *
 * Uses useContext directly (not useProjectContext) so that when the
 * Header is rendered in tests without a ProjectContextProvider (e.g.
 * header-projects-link.test.tsx, hybrid-nav-visibility.test.tsx) the
 * chip silently renders null instead of throwing. Production always has
 * the provider via FeedbackWidget in the root layout.
 */

import { useContext } from "react";
import Link from "next/link";
import ProjectSwitcher from "@/components/project-library/ProjectSwitcher";
import { ProjectCtx } from "@/contexts/ProjectContextProvider";

export default function ProjectNavChip(
  { authed = false }: { authed?: boolean } = {},
): React.ReactElement | null {
  const ctx = useContext(ProjectCtx);

  // No provider in tree (e.g. isolated Header unit tests) — render nothing.
  if (!ctx) return null;

  if (ctx.status === "idle" && !ctx.project) {
    // Anonymous / provider idle: render nothing (unchanged).
    if (!authed) return null;
    // Authenticated but no active project: offer a "Pick a project" affordance
    // (desktop-only, mirroring the chip's `hidden 2xl:inline-flex` wrapper).
    return (
      <div className="hidden 2xl:inline-flex items-center">
        <Link
          href="/projects"
          data-testid="project-nav-chip-pick"
          className="inline-flex items-center gap-1 rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
        >
          <span aria-hidden>+</span> Pick a project
        </Link>
      </div>
    );
  }

  return (
    <div className="hidden 2xl:inline-flex items-center">
      <ProjectSwitcher variant="topnav" />
    </div>
  );
}
