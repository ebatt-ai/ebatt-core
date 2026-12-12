"use client";

/**
 * ProjectSwitcher — shared project switcher dropdown used by both the
 * global top-nav chip (ProjectNavChip) and the chat chip (ProjectChip).
 *
 * Variants:
 *  - "topnav": always-visible footer "See all projects →". No "Clear
 *    active project" (switching, not clearing, is the top-nav scope).
 *  - "chat":   preserves legacy chat-chip behaviour — recent list,
 *    "See all projects →" AND "Clear active project" footer.
 *
 * The caller (ProjectNavChip) is responsible for hiding the chip when
 * the provider is unauthenticated/idle; this component always renders
 * when mounted.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useProjectContext } from "@/hooks/useProjectContext";
import type { ProjectContextSummary } from "@/lib/project-context/types";

export type ProjectSwitcherVariant = "topnav" | "chat";

interface ProjectSwitcherProps {
  variant: ProjectSwitcherVariant;
}

export default function ProjectSwitcher({
  variant,
}: ProjectSwitcherProps): React.ReactElement {
  const router = useRouter();
  const { project, listProjects, activate, deactivate } = useProjectContext();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<ProjectContextSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const testId = variant === "topnav" ? "project-nav-chip" : "project-chip";
  const emptyTestId =
    variant === "topnav" ? "project-nav-chip-empty" : "project-chip-empty";

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [open]);

  // Load recent projects when the dropdown opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    listProjects({ limit: 5 })
      .then((rows) => {
        if (!cancelled) setRecent(rows);
      })
      .catch(() => {
        if (!cancelled) setRecent([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, listProjects]);

  if (!project) {
    return (
      <button
        type="button"
        onClick={() => router.push("/projects/new")}
        data-testid={emptyTestId}
        className="project-switcher-empty inline-flex items-center gap-1 rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:border-cyan-500/50 hover:text-cyan-200"
      >
        <span aria-hidden>+</span> Start a project
      </button>
    );
  }

  return (
    <div
      ref={rootRef}
      className="relative inline-block"
      data-testid={testId}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={project.name}
        aria-label={
          variant === "chat"
            ? `Active project: ${project.name}. Click to switch.`
            : undefined
        }
        className={
          variant === "chat"
            ? "project-switcher-trigger project-switcher-trigger-chat inline-flex max-w-[280px] items-center gap-2 rounded-full border border-cyan-700/60 bg-slate-800 ring-1 ring-cyan-800/30 px-3 py-1 text-xs text-cyan-100 hover:border-cyan-500 hover:ring-cyan-600/50 transition-colors"
            : "project-switcher-trigger project-switcher-trigger-topnav inline-flex max-w-[280px] items-center gap-2 rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:border-slate-500"
        }
      >
        <span className="min-w-0 flex-1 truncate whitespace-nowrap">
          {project.name}
          <span className="text-slate-400">{" · Stage "}{project.stage}</span>
        </span>
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div
          role="menu"
          className="project-switcher-dropdown absolute right-0 z-20 mt-1 w-72 rounded-md border border-slate-700 bg-slate-900 shadow-lg"
        >
          {loading && (
            <div className="px-3 py-2 text-xs text-slate-400">Loading…</div>
          )}
          <ul className="max-h-60 overflow-auto">
            {recent.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => {
                    void activate(p.id);
                    setOpen(false);
                  }}
                  className="project-switcher-item w-full px-3 py-2 text-left text-sm text-slate-200 hover:bg-slate-800"
                >
                  {p.name}{" "}
                  <span className="text-xs text-slate-400 whitespace-nowrap">
                    · Stage {p.stage}
                  </span>
                </button>
              </li>
            ))}
            {!loading && recent.length === 0 && (
              <li className="px-3 py-2 text-xs text-slate-400">
                No recent projects
              </li>
            )}
          </ul>
          <div className="project-switcher-footer border-t border-slate-700 p-2 flex flex-col gap-1">
            <Link
              href="/projects"
              onClick={() => setOpen(false)}
              className="project-switcher-footer-link text-xs text-slate-300 hover:text-cyan-200"
            >
              See all projects →
            </Link>
            {variant === "chat" && (
              <button
                type="button"
                onClick={() => {
                  deactivate();
                  setOpen(false);
                }}
                className="project-switcher-footer-clear text-left text-xs text-slate-400 hover:text-slate-200"
              >
                Clear active project
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
