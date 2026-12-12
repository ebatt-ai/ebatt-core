// @vitest-environment jsdom
/**
 * EBATT-926 Sprint 3 — the /ai-assistant state table (SPEC §4.6).
 *
 * A supplied `ProjectCtx.Provider` value drives the provider states; the ensure
 * helper and the child surfaces are stubbed so only AiAssistantClient is exercised.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React, { useState } from "react";

const h = vi.hoisted(() => ({
  params: new URLSearchParams() as URLSearchParams,
  authState: "authenticated" as "loading" | "unauthenticated" | "authenticated",
  ensure: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  activate: vi.fn(),
  rejectActivate: false,
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => h.params,
  useRouter: () => ({ push: h.push, replace: h.replace, prefetch: vi.fn() }),
}));

vi.mock("@/hooks/useAuthCheck", () => ({
  useAuthCheck: () => ({
    state: h.authState,
    user: null,
    isAuthenticated: h.authState === "authenticated",
  }),
}));

vi.mock("@/lib/ai/ensure-chat-project", () => ({
  ensureChatProject: (...args: unknown[]) => h.ensure(...args),
}));

vi.mock("@/components/ai/BatteryAssistant", () => ({
  default: () => React.createElement("div", { "data-testid": "battery-assistant-stub" }),
}));

vi.mock("@/components/ai/ResumeSurface", () => ({
  default: () => React.createElement("div", { "data-testid": "resume-surface" }),
}));

vi.mock("@/components/workflow/WorkflowProgressBar", () => ({ WorkflowProgressBar: () => null }));

import AiAssistantClient from "@/app/ai-assistant/AiAssistantClient";
import {
  ProjectCtx,
  type ProjectContextValue,
  type ProviderStatus,
} from "@/contexts/ProjectContextProvider";
import type { ProjectContext } from "@/lib/project-context/types";

function makeProject(id: string): ProjectContext {
  return { id, name: id, stage: 1 } as unknown as ProjectContext;
}

function Harness({
  initialStatus,
  initialProject = null,
  error = null,
  activateMode = "load",
  initialAuthState,
}: {
  initialStatus: ProviderStatus;
  initialProject?: ProjectContext | null;
  error?: string | null;
  activateMode?: "load" | "ignore" | "error";
  initialAuthState?: "loading" | "unauthenticated" | "authenticated";
}): React.ReactElement {
  const [project, setProject] = useState<ProjectContext | null>(initialProject);
  const [status, setStatus] = useState<ProviderStatus>(initialStatus);
  const [providerError, setProviderError] = useState<string | null>(error);

  const activate = async (id: string): Promise<void> => {
    h.activate(id);
    // Mirror the real provider: status goes to "loading" before the fetch, and a
    // thrown fetch leaves it there (apiFetch has no catch around fetch/res.text()).
    if (h.rejectActivate) {
      setStatus("loading");
      throw new Error("network down");
    }
    if (activateMode === "ignore") return;
    if (activateMode === "error") {
      setStatus("error");
      setProviderError("Project not found");
      return;
    }
    setProject(makeProject(id));
    setStatus("ready");
  };

  const value: ProjectContextValue = {
    project,
    status,
    error: providerError,
    activate,
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    advanceStage: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(),
  };

  return (
    <ProjectCtx.Provider value={value}>
      <AiAssistantClient heading="AI Battery Assistant" initialAuthState={initialAuthState} />
    </ProjectCtx.Provider>
  );
}

beforeEach(() => {
  h.params = new URLSearchParams();
  h.authState = "authenticated";
  h.ensure.mockReset();
  h.push.mockReset();
  h.replace.mockReset();
  h.activate.mockReset();
  h.rejectActivate = false;
  h.ensure.mockResolvedValue({ id: "draft-1", projectCode: "PRJ-DRAFT", created: true });
});

afterEach(() => {
  cleanup();
});

describe("AiAssistantClient state table (EBATT-926 Sprint 3)", () => {
  it("1 — auth loading renders assistant-starting and no chat", () => {
    h.authState = "loading";
    render(<Harness initialStatus="idle" />);
    expect(screen.getByTestId("assistant-starting")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();
  });

  it("1b — a server-seeded unauthenticated state renders the anonymous chat shell, not the skeleton (EBATT-864)", () => {
    // page.tsx seeds this for a request with no session cookie. The hook has not
    // answered yet ("loading"), but the served HTML must carry the chat shell (the
    // disclosure and empty-chat intro live inside BatteryAssistant), so the EBATT-864
    // runtime probe finds them without executing JS.
    h.authState = "loading";
    render(<Harness initialStatus="idle" initialAuthState="unauthenticated" />);
    expect(screen.queryByTestId("assistant-starting")).not.toBeInTheDocument();
    expect(screen.getByTestId("battery-assistant-stub")).toBeInTheDocument();
    expect(screen.getByTestId("anonymous-chat-notice")).toBeInTheDocument();
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it("2 — signed-in with no project ensures a draft, activates it and shows the chat", async () => {
    render(<Harness initialStatus="idle" />);

    await waitFor(() => expect(h.ensure).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.activate).toHaveBeenCalledWith("draft-1"));
    await waitFor(() =>
      expect(screen.getByTestId("battery-assistant-stub")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("resume-surface")).not.toBeInTheDocument();
  });

  it("3 — the resume toggle shows ResumeSurface without a draft; New chat starts the ensure", async () => {
    render(<Harness initialStatus="idle" />);

    fireEvent.click(screen.getByTestId("resume-projects-toggle"));
    expect(await screen.findByTestId("resume-surface")).toBeInTheDocument();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    expect(h.ensure).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("new-chat-toggle"));
    await waitFor(() => expect(h.ensure).toHaveBeenCalledTimes(1));
  });

  it("4 — a URL project while the provider loads shows assistant-project-loading and no chat", () => {
    h.params = new URLSearchParams("projectId=url-1");
    render(<Harness initialStatus="loading" />);
    expect(screen.getByTestId("assistant-project-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it("5 — a URL project whose activation fails shows project-load-failure and Retry re-activates it", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    render(<Harness initialStatus="idle" activateMode="error" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(screen.getByText("Project not found")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledWith("url-1");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(h.activate).toHaveBeenCalledTimes(2);
    expect(h.activate).toHaveBeenCalledWith("url-1");
  });

  it("6 — a URL project while the provider shows a different ready project shows the failure", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    render(
      <Harness initialStatus="ready" initialProject={makeProject("other")} activateMode="ignore" />,
    );
    // F2: the ready-but-different project is treated as loading until an activation
    // for this parameter has been attempted, so the failure is deferred, not flashed.
    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledWith("url-1");
  });

  it("7 — a failed ensure shows assistant-save-error and Retry re-calls the helper", async () => {
    h.ensure.mockRejectedValue(new Error("ensure-default 500"));
    render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("assistant-save-error")).toBeInTheDocument();
    expect(screen.getByText("ensure-default 500")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(h.ensure).toHaveBeenCalledTimes(2));
  });

  it("8 — anonymous shows the chat plus the notice and a returnTo sign-in link", () => {
    h.authState = "unauthenticated";
    render(<Harness initialStatus="idle" />);

    expect(screen.getByTestId("battery-assistant-stub")).toBeInTheDocument();
    const notice = screen.getByTestId("anonymous-chat-notice");
    expect(notice.querySelector("a")).toHaveAttribute(
      "href",
      "/auth/login?returnTo=%2Fai-assistant",
    );
    expect(h.ensure).not.toHaveBeenCalled();
  });

  it("9 — unmounting while the ensure is in flight does not activate a stale project", async () => {
    let resolveEnsure: (value: unknown) => void = () => {};
    h.ensure.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveEnsure = resolve;
        }),
    );

    const { unmount } = render(<Harness initialStatus="idle" />);
    await waitFor(() => expect(h.ensure).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => {
      resolveEnsure({ id: "draft-late", projectCode: "PRJ-LATE", created: true });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(h.activate).not.toHaveBeenCalled();
  });

  it("10 — a URL project activates exactly once from idle and mounts the chat", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledTimes(1);
    expect(h.activate).toHaveBeenCalledWith("url-1");
    // Give any duplicate effect a chance to fire: the activation must not loop.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(h.activate).toHaveBeenCalledTimes(1);
  });

  it("11 — a rejected URL activate shows project-load-failure and Retry recovers", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    h.rejectActivate = true;
    render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(screen.getByText("network down")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledWith("url-1");

    h.rejectActivate = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledTimes(2);
  });

  it("12 — a rejected draft activate shows save-error; Retry re-runs the ensure from stuck loading", async () => {
    h.rejectActivate = true;
    render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("assistant-save-error")).toBeInTheDocument();
    expect(screen.getByText("network down")).toBeInTheDocument();
    // The provider is now stuck on "loading" for good; only the retry counter can re-run.
    expect(h.ensure).toHaveBeenCalledTimes(1);
    expect(h.activate).toHaveBeenCalledTimes(1);

    h.rejectActivate = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
    await waitFor(() => expect(h.ensure).toHaveBeenCalledTimes(2));
    expect(h.activate).toHaveBeenCalledWith("draft-1");
    expect(h.activate).toHaveBeenCalledTimes(2);
  });

  it("13 — a draft activate that ends in provider error carries the provider message", async () => {
    render(<Harness initialStatus="idle" activateMode="error" />);

    expect(await screen.findByTestId("assistant-save-error")).toBeInTheDocument();
    expect(screen.getByText("Project not found")).toBeInTheDocument();
    expect(screen.queryByTestId("battery-assistant-stub")).not.toBeInTheDocument();
  });

  it("14 — after a rejected URL activate, New chat clears the parameter and starts the draft ensure", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    h.rejectActivate = true;
    const view = render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(h.ensure).not.toHaveBeenCalled();

    h.rejectActivate = false;
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    // The real router.replace clears the query; simulate the resulting params.
    h.params = new URLSearchParams();
    view.rerender(<Harness initialStatus="idle" />);

    await waitFor(() => expect(h.ensure).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.activate).toHaveBeenCalledWith("draft-1"));
    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
  });

  it("15 — after a rejected URL activate, a new ?projectId=Y activates Y", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    h.rejectActivate = true;
    const view = render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledWith("url-1");

    // A Resume-card click to a different project is a same-route navigation: new params,
    // same provider (still stuck on "loading" from the rejected activate).
    h.rejectActivate = false;
    h.params = new URLSearchParams("projectId=url-2&intent=resume");
    view.rerender(<Harness initialStatus="idle" />);

    await waitFor(() => expect(h.activate).toHaveBeenCalledWith("url-2"));
    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
  });

  it("16 — after a provider 404 on X, a Resume card for Y activates Y and mounts the chat (G)", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    const view = render(<Harness initialStatus="idle" activateMode="error" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(screen.getByText("Project not found")).toBeInTheDocument();
    expect(h.activate).toHaveBeenCalledWith("url-1");

    // A Resume card for a different project is a same-route navigation: new params, the
    // same provider still reporting the previous project's error.
    h.params = new URLSearchParams("projectId=url-2&intent=resume");
    view.rerender(<Harness initialStatus="idle" activateMode="load" />);

    await waitFor(() => expect(h.activate).toHaveBeenCalledWith("url-2"));
    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("project-load-failure")).not.toBeInTheDocument();
  });

  it("17 — after a network reject, clearing the parameter lets the same Resume card activate X (E)", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    h.rejectActivate = true;
    const view = render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();
    expect(screen.getByText("network down")).toBeInTheDocument();

    h.rejectActivate = false;
    fireEvent.click(screen.getByRole("button", { name: "Resume a project" }));
    // The real router.replace clears the query; simulate the resulting params.
    h.params = new URLSearchParams();
    view.rerender(<Harness initialStatus="idle" />);
    expect(await screen.findByTestId("resume-surface")).toBeInTheDocument();

    // A Resume card for the same project X after the parameter was cleared.
    h.params = new URLSearchParams("projectId=url-1&intent=resume");
    view.rerender(<Harness initialStatus="idle" />);

    await waitFor(() => expect(h.activate).toHaveBeenCalledTimes(2));
    expect(h.activate).toHaveBeenLastCalledWith("url-1");
    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
  });

  it("18 — after a network reject and New chat, a Resume card for X activates X (C)", async () => {
    h.params = new URLSearchParams("projectId=url-1");
    h.rejectActivate = true;
    const view = render(<Harness initialStatus="idle" />);

    expect(await screen.findByTestId("project-load-failure")).toBeInTheDocument();

    h.rejectActivate = false;
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    h.params = new URLSearchParams();
    view.rerender(<Harness initialStatus="idle" />);

    await waitFor(() => expect(h.activate).toHaveBeenCalledWith("draft-1"));
    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();

    h.params = new URLSearchParams("projectId=url-1&intent=resume");
    view.rerender(<Harness initialStatus="idle" />);

    await waitFor(() => expect(h.activate).toHaveBeenCalledTimes(3));
    expect(h.activate).toHaveBeenLastCalledWith("url-1");
    expect(await screen.findByTestId("battery-assistant-stub")).toBeInTheDocument();
  });
});
