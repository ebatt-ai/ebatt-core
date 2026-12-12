// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, render } from "@testing-library/react";
import type { ReactNode } from "react";
import React from "react";

// --- Mocks (must be before component import) ---

const mockRouter = { replace: vi.fn(), push: vi.fn() };
const mockSearchParams = new URLSearchParams();
const useSearchParamsSpy = vi.fn(() => mockSearchParams);
vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => useSearchParamsSpy(),
  usePathname: () => "/test",
}));

// --- Import after mocks ---
import {
  ProjectContextProvider,
  patchSettled,
  type ProjectContextValue,
} from "@/contexts/ProjectContextProvider";
import { useProjectContext } from "@/hooks/useProjectContext";
import ActivateProjectOnView from "@/components/projects/ActivateProjectOnView";

// --- Helpers ---

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    id: "test-id",
    userId: "user-1",
    name: "Test Project",
    createdAt: "2026-04-01T00:00:00Z",
    updatedAt: "2026-04-01T00:00:00Z",
    archivedAt: null,
    stage: 1,
    stageStatuses: {},
    projectType: "battery",
    application: "telecom",
    location: { country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null },
    systemVoltageV: null,
    loadProfile: { presetId: null, steps: [] },
    backupTimeMinutes: null,
    temperatureRangeC: null,
    redundancy: null,
    standards: [],
    chemistryPreference: null,
    seismicZone: null,
    ieee485Result: null,
    h2VentResult: null,
    selectedBattery: { batteryId: null, userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null },
    shortlistBatteryIds: [],
    riskAssessment: null,
    escalationStatus: null,
    escalationId: null,
    rfqId: null,
    rfqStatus: null,
    manufacturersInvited: [],
    normalisedQuoteIds: [],
    selectedQuoteId: null,
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    cabinetPlacements: [],
    clearanceValidation: null,
    h2ZoneResult: null,
    layoutArtifacts: {},
    documentRegisterId: null,
    designPackageId: null,
    complianceChecklistItems: [],
    hybridTopology: null,
    hybridSimulationId: null,
    hybridOptimisationId: null,
    hybridSelectedDesign: null,
    primaryConversationId: null,
    pinnedArtifactIds: [],
    versionLabel: null,
    parentVersionId: null,
    ...overrides,
  };
}

function apiOk<T>(result: T) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, result, metadata: {} }),
    text: async () => JSON.stringify({ success: true, result, metadata: {} }),
  } as unknown as Response;
}

/** The real apiError envelope (src/lib/api/response.ts), not a fictional `detail` shape (EBATT-BUGFIX-1520). */
function apiErr(status: number, detail: string) {
  const body = { success: false, error: { type: "not_found_error", message: detail }, metadata: {} };
  return {
    ok: false,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function wrapper({ children }: { children: ReactNode }) {
  return <ProjectContextProvider>{children}</ProjectContextProvider>;
}

// --- Tests ---

describe("ProjectContextProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    sessionStorage.clear();
    mockRouter.replace.mockClear();
    mockRouter.push.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("status starts as 'idle' with project: null", () => {
    const { result } = renderHook(() => useProjectContext(), { wrapper });
    expect(result.current.status).toBe("idle");
    expect(result.current.project).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("activate(id) transitions to 'ready' and sets project", async () => {
    const proj = makeProject();
    vi.mocked(fetch).mockResolvedValueOnce(apiOk({ project: proj }));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    await act(async () => {
      await result.current.activate("test-id");
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.project?.id).toBe("test-id");
    expect(result.current.project?.name).toBe("Test Project");
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/projects/test-id",
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("activate(id) with 404 transitions to 'error'", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(apiErr(404, "Not found"));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    await act(async () => {
      await result.current.activate("bad-id");
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Not found");
    expect(result.current.project).toBeNull();
  });

  it("deactivate() clears project, sets status to 'idle'", async () => {
    const proj = makeProject();
    vi.mocked(fetch).mockResolvedValueOnce(apiOk({ project: proj }));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    await act(async () => {
      await result.current.activate("test-id");
    });
    expect(result.current.status).toBe("ready");

    act(() => {
      result.current.deactivate();
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.project).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("patchContext applies optimistic update then merges server response", async () => {
    const proj = makeProject();
    const patched = makeProject({ name: "Updated Name" });
    vi.mocked(fetch)
      .mockResolvedValueOnce(apiOk({ project: proj }))
      .mockResolvedValueOnce(apiOk({ project: patched }));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    await act(async () => {
      await result.current.activate("test-id");
    });

    const onSettled = vi.fn();
    await act(async () => {
      await result.current.patchContext({ name: "Updated Name" }, onSettled);
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.project?.name).toBe("Updated Name");
    expect(fetch).toHaveBeenCalledTimes(2);
    // EBATT-549 case 1: a stored patch reports true, exactly once.
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(true);
  });

  it("patchContext rolls back on server error", async () => {
    const proj = makeProject({ name: "Original" });
    vi.mocked(fetch)
      .mockResolvedValueOnce(apiOk({ project: proj }))
      .mockResolvedValueOnce(apiErr(500, "Server error"));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    await act(async () => {
      await result.current.activate("test-id");
    });

    const onSettled = vi.fn();
    await act(async () => {
      await result.current.patchContext({ name: "Should Rollback" }, onSettled);
    });

    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Server error");
    expect(result.current.project?.name).toBe("Original");
    // EBATT-549 case 2: a non-2xx answer reports false, exactly once.
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(false);
  });

  it("should report not saved and make no request when no project is active", async () => {
    const { result } = renderHook(() => useProjectContext(), { wrapper });
    const onSettled = vi.fn();

    await act(async () => {
      await result.current.patchContext({ name: "x" }, onSettled);
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("should roll back, report not saved and reject when the request throws", async () => {
    const proj = makeProject({ name: "Original" });
    vi.mocked(fetch)
      .mockResolvedValueOnce(apiOk({ project: proj }))
      .mockRejectedValueOnce(new Error("offline"));

    const { result } = renderHook(() => useProjectContext(), { wrapper });
    await act(async () => {
      await result.current.activate("test-id");
    });

    const onSettled = vi.fn();
    await act(async () => {
      await expect(
        result.current.patchContext({ name: "New" }, onSettled),
      ).rejects.toThrow("offline");
    });

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(onSettled).toHaveBeenCalledWith(false);
    expect(result.current.project?.name).toBe("Original");
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("offline");
  });

  it("should send one coalesced PATCH and report to every callback when two debounced patches land within 500 ms", async () => {
    const proj = makeProject();
    vi.mocked(fetch)
      .mockResolvedValueOnce(apiOk({ project: proj }))
      .mockResolvedValueOnce(apiOk({ project: makeProject({ name: "N", projectType: "hybrid" }) }));

    const { result } = renderHook(() => useProjectContext(), { wrapper });
    await act(async () => {
      await result.current.activate("test-id");
    });

    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      const cb1 = vi.fn();
      const cb2 = vi.fn();
      act(() => {
        result.current.patchContextDebounced({ name: "N" }, cb1);
        result.current.patchContextDebounced({ projectType: "hybrid" }, cb2);
      });
      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(fetch).toHaveBeenCalledTimes(2);
      const init = vi.mocked(fetch).mock.calls[1][1] as RequestInit;
      expect(JSON.parse(init.body as string)).toEqual({ name: "N", projectType: "hybrid" });
      expect(cb1).toHaveBeenCalledWith(true);
      expect(cb2).toHaveBeenCalledWith(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should resolve patchSettled only from a reported outcome", async () => {
    await expect(patchSettled(vi.fn(async () => {}), {})).resolves.toBe(false);
    await expect(
      patchSettled(async (_p, done) => done?.(true), {}),
    ).resolves.toBe(true);
  });

  it("createProject calls POST and sets project active", async () => {
    const created = makeProject({ id: "new-id", name: "New Project" });
    vi.mocked(fetch).mockResolvedValueOnce(apiOk({ project: created }));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    let returned: unknown;
    await act(async () => {
      returned = await result.current.createProject("New Project", {
        application: "substation",
      });
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.project?.id).toBe("new-id");
    expect((returned as { id: string }).id).toBe("new-id");
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/projects",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "New Project", application: "substation" }),
      }),
    );
  });

  it("createProject throws on API failure", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(apiErr(400, "Bad request"));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    let thrownError: Error | undefined;
    await act(async () => {
      try {
        await result.current.createProject("Fail");
      } catch (e) {
        thrownError = e as Error;
      }
    });

    expect(thrownError?.message).toBe("Bad request");
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Bad request");
  });

  it("createProject rejects with the 401 envelope message, never [object Object] (EBATT-BUGFIX-1520)", async () => {
    const msg = "Authentication required. Please log in at https://kereru.example/auth/login";
    vi.mocked(fetch).mockResolvedValueOnce(apiErr(401, msg));

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    let thrown: unknown;
    await act(async () => {
      try {
        await result.current.createProject("Unauthenticated");
      } catch (e) {
        thrown = e;
      }
    });

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe(msg);
    expect(result.current.error).toBe(msg);
    expect(result.current.status).toBe("error");
  });

  it("createProject rejects with the HTTP fallback on a non-JSON 502 body (EBATT-BUGFIX-1520)", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 502,
      text: async () => "<html><body>Bad Gateway</body></html>",
      json: async () => { throw new SyntaxError("Unexpected token <"); },
    } as unknown as Response);

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    let thrown: unknown;
    await act(async () => {
      try {
        await result.current.createProject("Gateway");
      } catch (e) {
        thrown = e;
      }
    });

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe("Request failed (HTTP 502)");
    expect(result.current.error).toBe("Request failed (HTTP 502)");
  });

  it("archiveActive calls PATCH archive then deactivates", async () => {
    const proj = makeProject();
    vi.mocked(fetch)
      .mockResolvedValueOnce(apiOk({ project: proj }))
      .mockResolvedValueOnce(
        apiOk({ id: "test-id", archivedAt: "2026-04-17T00:00:00Z" }),
      );

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    await act(async () => {
      await result.current.activate("test-id");
    });

    await act(async () => {
      await result.current.archiveActive();
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.project).toBeNull();
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/projects/test-id/archive",
      expect.objectContaining({ method: "PATCH" }),
    );
  });

  it("listProjects returns ProjectContextSummary[] from API", async () => {
    const summaries = [
      { id: "p1", name: "Project 1", application: "telecom", projectType: "battery", stage: 1, updatedAt: "2026-04-01", archivedAt: null },
      { id: "p2", name: "Project 2", application: "ups", projectType: "battery", stage: 3, updatedAt: "2026-04-02", archivedAt: null },
    ];
    vi.mocked(fetch).mockResolvedValueOnce(
      apiOk({ projects: summaries, total: 2 }),
    );

    const { result } = renderHook(() => useProjectContext(), { wrapper });

    let list: unknown;
    await act(async () => {
      list = await result.current.listProjects({ limit: 10 });
    });

    expect(Array.isArray(list)).toBe(true);
    expect((list as unknown[]).length).toBe(2);
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/projects?limit=10",
      expect.objectContaining({ credentials: "include" }),
    );
  });
});

describe("ProjectContextProvider — EBATT-534 reads the URL without useSearchParams", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    sessionStorage.clear();
    mockRouter.replace.mockClear();
    useSearchParamsSpy.mockClear();
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("P1: activates the ?projectId in the URL on mount", async () => {
    window.history.replaceState(null, "", "/test?projectId=url-id");
    vi.mocked(fetch).mockResolvedValueOnce(apiOk({ project: makeProject({ id: "url-id" }) }));
    const { result } = renderHook(() => useProjectContext(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(fetch).toHaveBeenCalledWith("/api/v1/projects/url-id", expect.anything());
  });

  it("P2: deactivate() drops projectId from the current URL and keeps the rest", async () => {
    window.history.replaceState(null, "", "/test?projectId=url-id&tab=docs");
    vi.mocked(fetch).mockResolvedValueOnce(apiOk({ project: makeProject({ id: "url-id" }) }));
    const { result } = renderHook(() => useProjectContext(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => {
      result.current.deactivate();
    });
    expect(mockRouter.replace).toHaveBeenCalledWith("/test?tab=docs");
  });

  it("P3: never calls useSearchParams — no Suspense boundary sits above this provider", () => {
    renderHook(() => useProjectContext(), { wrapper });
    expect(useSearchParamsSpy).not.toHaveBeenCalled();
  });
});

// --- EBATT-560 (#1234): activate on arrival, latest activate wins ---

/** GET /api/v1/projects/{id} answers only when the test releases that id. */
function holdGets(): (id: string, res?: Response) => Promise<void> {
  const held = new Map<string, (r: Response) => void>();
  vi.mocked(fetch).mockImplementation(
    (url) => new Promise<Response>((resolve) => { held.set(String(url).split("/").pop()!, resolve); }),
  );
  return async (id, res = apiOk({ project: makeProject({ id, name: `Project ${id}` }) })) => {
    await act(async () => { held.get(id)!(res); });
  };
}

/** The provider with the page's activator as a child; `view.id` is read on every render. */
function viewWrapper(view: { id: string | null }) {
  return ({ children }: { children: ReactNode }) => (
    <ProjectContextProvider>
      {view.id ? <ActivateProjectOnView projectId={view.id} /> : null}
      {children}
    </ProjectContextProvider>
  );
}

/** The project GETs made so far, in call order. */
function projectGets(): string[] {
  return vi
    .mocked(fetch)
    .mock.calls.map(([url]) => String(url))
    .filter((url) => url.startsWith("/api/v1/projects/"));
}

const STORED = () => sessionStorage.getItem("ebatt.activeProjectId");

describe("ProjectContextProvider — EBATT-560 activate on arrival", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    sessionStorage.clear();
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("T1: should keep the latest activate call and drop a superseded answer, error included", async () => {
    const release = holdGets();
    const { result } = renderHook(() => useProjectContext(), { wrapper });
    let calls: Promise<void>[] = [];
    act(() => {
      calls = [result.current.activate("A"), result.current.activate("B")];
    });

    await release("B");
    await release("A", apiErr(404, "gone"));
    await act(async () => {
      await Promise.all(calls);
    });

    expect(result.current.project?.id).toBe("B");
    expect(result.current.status).toBe("ready");
    expect(result.current.error).toBeNull();
    expect(STORED()).toBe("B");
  });

  it("T2: should request only the viewed project on a hard load when the child effect runs first", async () => {
    sessionStorage.setItem("ebatt.activeProjectId", "A");
    const release = holdGets();
    const { result } = renderHook(() => useProjectContext(), {
      wrapper: viewWrapper({ id: "B" }),
    });

    expect(projectGets()).toEqual(["/api/v1/projects/B"]);

    await release("B");
    expect(result.current.project?.id).toBe("B");
    expect(STORED()).toBe("B");
  });

  it.each([
    ["B", "A"],
    ["A", "B"],
  ])(
    "T3: should end on the viewed project when the provider restores first (release %s then %s)",
    async (first, second) => {
      sessionStorage.setItem("ebatt.activeProjectId", "A");
      const release = holdGets();
      const view: { id: string | null } = { id: null };
      const { result, rerender } = renderHook(() => useProjectContext(), {
        wrapper: viewWrapper(view),
      });
      expect(projectGets()).toEqual(["/api/v1/projects/A"]);

      view.id = "B";
      rerender();
      expect(projectGets()).toEqual(["/api/v1/projects/A", "/api/v1/projects/B"]);

      await release(first);
      // The superseded restore of A never becomes the active project, even briefly.
      expect(result.current.project?.id).not.toBe("A");
      await release(second);

      expect(result.current.project?.id).toBe("B");
      expect(STORED()).toBe("B");
    },
  );

  it("T4: should make no request when the viewed project is already active", async () => {
    const release = holdGets();
    const view: { id: string | null } = { id: null };
    const { result, rerender } = renderHook(() => useProjectContext(), {
      wrapper: viewWrapper(view),
    });
    act(() => {
      void result.current.activate("B");
    });
    await release("B");
    expect(projectGets()).toHaveLength(1);

    view.id = "B";
    rerender();

    expect(projectGets()).toHaveLength(1);
    expect(result.current.project?.id).toBe("B");
  });

  it("T5: should not take back a chip switch, and should treat a new id as a new arrival", async () => {
    const release = holdGets();
    const view: { id: string | null } = { id: "B" };
    const { result, rerender } = renderHook(() => useProjectContext(), {
      wrapper: viewWrapper(view),
    });
    await release("B");
    expect(result.current.project?.id).toBe("B");

    // The header chip's call (ProjectSwitcher.tsx), made while still on B's page.
    act(() => {
      void result.current.activate("C");
    });
    await release("C");
    rerender();
    await act(async () => {});

    expect(result.current.project?.id).toBe("C");
    expect(projectGets()).toEqual(["/api/v1/projects/B", "/api/v1/projects/C"]);

    view.id = "D";
    rerender();
    await release("D");
    expect(result.current.project?.id).toBe("D");
  });

  it("T6: should render nothing and make no request without a provider", () => {
    const { container } = render(<ActivateProjectOnView projectId="B" />);
    expect(container.innerHTML).toBe("");
    expect(fetch).not.toHaveBeenCalled();
  });
});
