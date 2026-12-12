// @vitest-environment jsdom
/**
 * EBATT-216 Sprint 7 — SignupGateModal trigger wiring.
 *
 * Four Vitest cases per plan §Test Requirements:
 *   1. install-docs-card: anon (project=null) + requestSignupGate in context
 *      → "Sign up to save" button renders and click fires callback.
 *   2. install-docs-card: authed project present → normal Save button, no anon CTA.
 *   3. container-loading-card: anon → "Sign up to save" button renders + fires.
 *   4. container-loading-card: authed → normal Save button, no anon CTA.
 *
 * Mocks useProjectContext + useSaveAiDeliverable (card collaborators) and
 * wraps every render in ChatActionProvider so useChatAction() returns a
 * concrete value with a spy-able requestSignupGate field.
 */
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// ----- Module mocks (must be declared before card imports) ---------------

let mockProject: { id: string; name: string } | null = null;
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    status: mockProject ? "ready" : "idle",
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(),
  }),
  useActiveProject: () => mockProject,
}));

vi.mock("@/hooks/useSaveAiDeliverable", () => ({
  useSaveAiDeliverable: () => ({
    saveDeliverable: vi.fn(),
    saving: false,
    error: null,
  }),
}));

vi.mock("@react-pdf/renderer", () => ({
  Document: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Page: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Text: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  View: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  // EBATT-226 Sprint 4: install-docs-card now imports the production
  // InstallationChecklist + MaintenanceSchedule templates, which transitively
  // pull StyleSheet/Svg/Image into module scope.
  StyleSheet: { create: (s: unknown) => s },
  Image: () => null,
  Svg: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Path: () => null,
  G: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Line: () => null,
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.4 stub"], { type: "application/pdf" })),
  }),
}));

import { InstallDocsCard } from "@/components/ai/cards/install-docs-card";
import type { InstallationDocsOutput } from "@/components/ai/cards/install-docs-card";
import { ContainerLoadingPlanCard } from "@/components/ai/cards/container-loading-card";
import type { ContainerLoadingPlanOutput } from "@/components/ai/cards/container-loading-card";
import { ChatActionProvider } from "@/components/ai/ChatActionContext";

// ----- Fixtures ----------------------------------------------------------

function installDocsOutput(
  overrides: Partial<InstallationDocsOutput> = {},
): InstallationDocsOutput {
  return {
    workflowId: "wf-1",
    chemistry: "vrla",
    chemistryName: "VRLA",
    batteryModel: "C&D MSE-12V155",
    documentsReady: ["installation_checklist"],
    installationSections: 6,
    maintenanceTasks: 12,
    shouldSuggestSave: true,
    targetDocType: "INSTALL",
    summary: "Installation checklist ready.",
    ...overrides,
  };
}

function containerOutput(
  overrides: Partial<ContainerLoadingPlanOutput> = {},
): ContainerLoadingPlanOutput {
  return {
    workflowId: "wf-1",
    containerType: "40ft HC",
    containersRequired: 1,
    palletsPerContainer: 20,
    totalPallets: 18,
    batteriesPerPallet: 24,
    totalBatteriesLoaded: 432,
    stackingLevels: 2,
    batteryGrid: "6×4",
    volumeUtilization: 78.5,
    weightUtilization: 62.1,
    documentsReady: ["loading_plan"],
    summary: "Loading plan ready.",
    shouldSuggestSave: true,
    targetDocType: "CONTAINER",
    ...overrides,
  };
}

// Renders children wrapped in ChatActionProvider with a spy-able
// requestSignupGate + explicit isAuthenticated flag. sendMessage is a no-op
// for these tests.
function renderWithChatAction(
  node: React.ReactNode,
  opts: { isAuthenticated: boolean; requestSignupGate?: () => void } = {
    isAuthenticated: false,
  },
) {
  const value = {
    sendMessage: async () => {},
    requestSignupGate: opts.requestSignupGate,
    isAuthenticated: opts.isAuthenticated,
  };
  return render(
    <ChatActionProvider value={value}>{node}</ChatActionProvider>,
  );
}

beforeEach(() => {
  mockProject = null;
});

afterEach(() => {
  cleanup();
});

// ----- Cases -------------------------------------------------------------

describe("InstallDocsCard — signup-gate wiring (EBATT-216 Sprint 7)", () => {
  it("anon: renders 'Sign up to save' and click fires requestSignupGate", () => {
    mockProject = null;
    const spy = vi.fn();
    renderWithChatAction(<InstallDocsCard data={installDocsOutput()} />, {
      isAuthenticated: false,
      requestSignupGate: spy,
    });

    const btn = screen.getByRole("button", { name: /sign up to save/i });
    expect(btn).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /save to project/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(btn);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("authed with project: renders normal Save button, no anon CTA", () => {
    mockProject = { id: "proj-1", name: "DC-ALPHA" };
    const spy = vi.fn();
    renderWithChatAction(<InstallDocsCard data={installDocsOutput()} />, {
      isAuthenticated: true,
      requestSignupGate: spy,
    });

    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /sign up to save/i }),
    ).not.toBeInTheDocument();
  });

  // #47 fix: authed user with no project sees Save (hook bootstraps default).
  it("authed without project: renders Save button (hook bootstraps), no anon CTA", () => {
    mockProject = null;
    const spy = vi.fn();
    renderWithChatAction(<InstallDocsCard data={installDocsOutput()} />, {
      isAuthenticated: true,
      requestSignupGate: spy,
    });

    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /sign up to save/i }),
    ).not.toBeInTheDocument();
  });
});

describe("ContainerLoadingPlanCard — signup-gate wiring (EBATT-216 Sprint 7)", () => {
  it("anon: renders 'Sign up to save' and click fires requestSignupGate", () => {
    mockProject = null;
    const spy = vi.fn();
    renderWithChatAction(<ContainerLoadingPlanCard data={containerOutput()} />, {
      isAuthenticated: false,
      requestSignupGate: spy,
    });

    const btn = screen.getByRole("button", { name: /sign up to save/i });
    expect(btn).toBeInTheDocument();
    fireEvent.click(btn);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("authed with project: renders normal Save button, no anon CTA", () => {
    mockProject = { id: "proj-1", name: "DC-ALPHA" };
    const spy = vi.fn();
    renderWithChatAction(<ContainerLoadingPlanCard data={containerOutput()} />, {
      isAuthenticated: true,
      requestSignupGate: spy,
    });

    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /sign up to save/i }),
    ).not.toBeInTheDocument();
  });

  // #47 fix: authed user with no project sees Save (hook bootstraps default).
  it("authed without project: renders Save button (hook bootstraps), no anon CTA", () => {
    mockProject = null;
    const spy = vi.fn();
    renderWithChatAction(<ContainerLoadingPlanCard data={containerOutput()} />, {
      isAuthenticated: true,
      requestSignupGate: spy,
    });

    expect(
      screen.getByRole("button", { name: /save to project/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /sign up to save/i }),
    ).not.toBeInTheDocument();
  });
});
