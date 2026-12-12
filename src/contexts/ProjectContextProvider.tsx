"use client";

import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter, usePathname } from "next/navigation";
import type {
  ProjectContext,
  ProjectContextPatch,
  ProjectContextSummary,
} from "@/lib/project-context/types";
import { apiErrorMessage } from "@/lib/api/client-error-message";

export type ProviderStatus =
  | "idle"
  | "loading"
  | "ready"
  | "patching"
  | "error";

export interface ProjectContextValue {
  project: ProjectContext | null;
  status: ProviderStatus;
  error: string | null;
  activate: (projectId: string) => Promise<void>;
  deactivate: () => void;
  /**
   * EBATT-549 (#1140): `onSettled` is called exactly once, with `true` only when the
   * server stored the patch — `false` for no active project, a non-2xx answer or a
   * thrown request. Save feedback reads this outcome, never `Boolean(project)`.
   */
  patchContext: (patch: ProjectContextPatch, onSettled?: (ok: boolean) => void) => Promise<void>;
  /** EBATT-549: every `onSettled` of one coalesced batch receives that batch's outcome. */
  patchContextDebounced: (patch: ProjectContextPatch, onSettled?: (ok: boolean) => void) => void;
  /**
   * EBATT-223 Sprint 2 — atomic stage advance helper.
   *
   * Idempotent thin wrapper around `patchContext` that posts
   * `{ stage: max(currentStage, targetStage) }` only when the local
   * `project.stage` is below the target. No-ops when already at or past
   * `targetStage`, including the network round-trip. Spec §2.1 / §4.2.
   *
   * Atomicity note: monotonicity is enforced client-side via Math.max.
   * Server-side `UPDATE … SET stage = MAX(stage, ?)` hardening is a
   * follow-up — the only race is two-tab simultaneous saves (very low
   * incidence in practice).
   */
  advanceStage: (targetStage: number) => Promise<void>;
  createProject: (
    name: string,
    patch?: Pick<ProjectContextPatch, "application" | "projectType"> & {
      /**
       * Optional user-supplied project code (EBATT-214 Sprint 2). Must match
       * `^[A-Z0-9-]{2,20}$`. Blank/undefined → server generates `PRJ-<6hex>`.
       * Immutable after creation.
       */
      projectCode?: string;
      /**
       * BUG-FIX-147: optional ISO 3166-1 alpha-2 country and free-text region.
       * Persisted into project_contexts.location_json so the AI extension
       * (assembleProjectContext) resolves regional vendor/compliance hints.
       */
      country?: string;
      region?: string;
    },
  ) => Promise<ProjectContext>;
  archiveActive: () => Promise<void>;
  listProjects: (opts?: {
    includeArchived?: boolean;
    limit?: number;
    offset?: number;
  }) => Promise<ProjectContextSummary[]>;
}

const STORAGE_KEY = "ebatt.activeProjectId";

export const ProjectCtx = createContext<ProjectContextValue | null>(null);

/**
 * EBATT-549 (#1140): awaitable form of `patchContext`'s outcome. Resolves `true` only
 * when the server stored the patch. A `patchContext` that finishes without reporting
 * (a test double) counts as not saved; the first `resolve` wins, and the provider
 * reports before its own promise settles.
 */
export function patchSettled(
  patchContext: ProjectContextValue["patchContext"],
  patch: ProjectContextPatch,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    void Promise.resolve(patchContext(patch, resolve)).then(
      () => resolve(false),
      () => resolve(false),
    );
  });
}

/** Safe sessionStorage access (SSR / incognito safe) */
function ssGet(): string | null {
  try { return sessionStorage.getItem(STORAGE_KEY); } catch { return null; }
}
function ssSet(v: string): void {
  try { sessionStorage.setItem(STORAGE_KEY, v); } catch { /* ignore */ }
}
function ssClear(): void {
  try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

async function apiFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  const text = await res.text();
  let json: { success?: boolean; result?: T } | null;
  try { json = JSON.parse(text); } catch { json = null; } // non-JSON body (HTML 5xx page, empty 502)
  if (!res.ok || !json?.success) {
    return { ok: false, error: apiErrorMessage(json, res.status) };
  }
  return { ok: true, data: json.result as T };
}

const DEBOUNCE_MS = 500;

/**
 * The current URL's query string, read when called (EBATT-534). Used instead of
 * useSearchParams(): this provider wraps every page from the root layout, and
 * useSearchParams() needs a Suspense boundary above it — a boundary around every
 * page, which let the root shell stream before any page rendered, so a page's
 * notFound()/redirect() could only answer HTTP 200 (#1138). Called only from
 * effects and event handlers, never during render.
 */
function currentSearchParams(): URLSearchParams {
  return new URLSearchParams(window.location.search);
}

export function ProjectContextProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const router = useRouter();
  const pathname = usePathname();

  const [project, setProject] = useState<ProjectContext | null>(null);
  const [status, setStatus] = useState<ProviderStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatch = useRef<ProjectContextPatch>({});
  const pendingSettled = useRef<Array<(ok: boolean) => void>>([]);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, []);

  // EBATT-560 (#1234): every activate() call takes the next ticket, and only the newest
  // call may apply its answer, so a slower earlier GET (the mount restore of the stored
  // id, or a quick second chip click) can never overwrite a later choice.
  const activateSeq = useRef(0);

  // --- activate ---
  const activate = useCallback(async (projectId: string): Promise<void> => {
    const seq = ++activateSeq.current;
    setStatus("loading");
    setError(null);
    const res = await apiFetch<{ project: ProjectContext }>(
      `/api/v1/projects/${encodeURIComponent(projectId)}`,
    );
    if (seq !== activateSeq.current) return; // superseded: the later call owns status, project and storage
    if (!res.ok) {
      setStatus("error");
      setError(res.error);
      return;
    }
    setProject(res.data.project);
    ssSet(projectId);
    setStatus("ready");
  }, []);

  // --- deactivate ---
  const deactivate = useCallback((): void => {
    setProject(null);
    setStatus("idle");
    setError(null);
    ssClear();

    const params = currentSearchParams();
    if (params.has("projectId")) {
      params.delete("projectId");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    }
  }, [pathname, router]);

  // --- patchContext (immediate) ---
  const patchContext = useCallback(
    async (patch: ProjectContextPatch, onSettled?: (ok: boolean) => void): Promise<void> => {
      if (!project) {
        onSettled?.(false);
        return;
      }
      const prev = project;
      setProject((p) => (p ? { ...p, ...patch, updatedAt: p.updatedAt } : p));
      setStatus("patching");

      const res = await apiFetch<{ project: ProjectContext }>(
        `/api/v1/projects/${encodeURIComponent(project.id)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      ).catch((err: unknown) => {
        // EBATT-549: a thrown request (offline) is a failed save too —
        // roll back like a non-2xx answer, report it, and rethrow for awaiting callers.
        setProject(prev);
        setStatus("error");
        setError(err instanceof Error ? err.message : "Request failed");
        onSettled?.(false);
        throw err;
      });
      if (!res.ok) {
        setProject(prev);
        setStatus("error");
        setError(res.error);
        onSettled?.(false);
        return;
      }
      setProject(res.data.project);
      setStatus("ready");
      setError(null);
      onSettled?.(true);
    },
    [project],
  );

  // --- advanceStage (EBATT-223 Sprint 2) ---
  const advanceStage = useCallback(
    async (targetStage: number): Promise<void> => {
      if (!project) return;
      const nextStage = Math.max(project.stage, targetStage);
      if (nextStage <= project.stage) return;
      await patchContext({ stage: nextStage as ProjectContext["stage"] });
    },
    [project, patchContext],
  );

  // --- patchContextDebounced ---
  const patchContextDebounced = useCallback(
    (patch: ProjectContextPatch, onSettled?: (ok: boolean) => void): void => {
      pendingPatch.current = { ...pendingPatch.current, ...patch };
      if (onSettled) pendingSettled.current.push(onSettled);
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      debounceTimer.current = setTimeout(() => {
        const coalesced = pendingPatch.current;
        const settled = pendingSettled.current;
        pendingPatch.current = {};
        pendingSettled.current = [];
        void patchContext(coalesced, (ok) => settled.forEach((cb) => cb(ok)));
      }, DEBOUNCE_MS);
    },
    [patchContext],
  );

  // --- createProject ---
  const createProject = useCallback(
    async (
      name: string,
      patch?: Pick<ProjectContextPatch, "application" | "projectType"> & {
        projectCode?: string;
        country?: string;
        region?: string;
      },
    ): Promise<ProjectContext> => {
      setStatus("loading");
      setError(null);

      const body: Record<string, unknown> = { name };
      if (patch?.application) body.application = patch.application;
      if (patch?.projectType) body.projectType = patch.projectType;
      if (patch?.projectCode) body.projectCode = patch.projectCode;
      if (patch?.country) body.country = patch.country;
      if (patch?.region) body.region = patch.region;

      const res = await apiFetch<{ project: ProjectContext }>(
        "/api/v1/projects",
        { method: "POST", body: JSON.stringify(body) },
      );
      if (!res.ok) {
        setStatus("error");
        setError(res.error);
        throw new Error(res.error);
      }
      const created = res.data.project;
      setProject(created);
      ssSet(created.id);
      setStatus("ready");
      return created;
    },
    [],
  );

  // --- archiveActive ---
  const archiveActive = useCallback(async (): Promise<void> => {
    if (!project) return;
    setStatus("patching");
    const res = await apiFetch<{ id: string; archivedAt: string }>(
      `/api/v1/projects/${encodeURIComponent(project.id)}/archive`,
      { method: "PATCH" },
    );
    if (!res.ok) {
      setStatus("error");
      setError(res.error);
      return;
    }
    deactivate();
  }, [project, deactivate]);

  // --- listProjects ---
  const listProjects = useCallback(
    async (opts?: {
      includeArchived?: boolean;
      limit?: number;
      offset?: number;
    }): Promise<ProjectContextSummary[]> => {
      const params = new URLSearchParams();
      if (opts?.includeArchived) params.set("includeArchived", "true");
      if (opts?.limit) params.set("limit", String(opts.limit));
      if (opts?.offset) params.set("offset", String(opts.offset));
      const qs = params.toString();
      const url = qs ? `/api/v1/projects?${qs}` : "/api/v1/projects";

      const res = await apiFetch<{
        projects: ProjectContextSummary[];
        total: number;
      }>(url);
      if (!res.ok) return [];
      return res.data.projects;
    },
    [],
  );

  // --- Hydration on mount ---
  useEffect(() => {
    // EBATT-560: a child that asked for a project before this effect ran (an owned
    // project page's ActivateProjectOnView; child effects run first in one commit)
    // outranks the stored id, which is the project the user just left.
    if (activateSeq.current > 0) return;
    const urlId = currentSearchParams().get("projectId");
    const storedId = ssGet();
    const id = urlId ?? storedId;
    if (id && status === "idle") {
      activate(id);
    }
    // Run once on mount only
  }, []);

  // --- Context value (memoised) ---
  const value = useMemo<ProjectContextValue>(
    () => ({
      project,
      status,
      error,
      activate,
      deactivate,
      patchContext,
      patchContextDebounced,
      advanceStage,
      createProject,
      archiveActive,
      listProjects,
    }),
    [
      project,
      status,
      error,
      activate,
      deactivate,
      patchContext,
      patchContextDebounced,
      advanceStage,
      createProject,
      archiveActive,
      listProjects,
    ],
  );

  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}
