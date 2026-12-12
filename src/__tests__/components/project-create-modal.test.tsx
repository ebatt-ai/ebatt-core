// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import React from "react";

// --- Mock useProjectContext ---

const mockCreateProject = vi.fn();
vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    createProject: mockCreateProject,
    project: null,
    status: "idle",
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(),
    patchContextDebounced: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(),
  }),
}));

// Mock lucide-react X icon to avoid SVG rendering issues
vi.mock("lucide-react", () => ({
  X: ({ size: _size, ...props }: { size?: number } & Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": "x-icon", ...props }),
}));

import ProjectCreateModal from "@/components/projects/ProjectCreateModal";
import { ToastProvider } from "@/components/ui/ToastProvider";

// EBATT-498: the modal now calls useToast(), which throws outside its provider
// (ToastProvider.tsx:52-56). Every render in this file goes through this helper
// so the component sees the same provider it has in production (layout.tsx).
// The toast list itself is portalled to document.body, so assertions on it must
// use `screen.*` (which queries document.body) rather than the returned container.
function renderModal(
  props: React.ComponentProps<typeof ProjectCreateModal>,
): ReturnType<typeof render> {
  return render(
    <ToastProvider>
      <ProjectCreateModal {...props} />
    </ToastProvider>,
  );
}

describe("ProjectCreateModal", () => {
  const onClose = vi.fn();
  const onCreated = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    cleanup();
  });

  it("renders when open={true}, hidden when open={false}", () => {
    const { unmount } = renderModal({
      open: true,
      onClose,
      onCreated,
    });
    expect(screen.getByText("New Project")).toBeInTheDocument();
    unmount();

    renderModal({ open: false, onClose, onCreated });
    expect(screen.queryByText("New Project")).not.toBeInTheDocument();
  });

  it("name input reflects typed value", async () => {
    const user = userEvent.setup();
    renderModal({ open: true, onClose, onCreated });

    const input = screen.getByLabelText("Project name");
    await user.type(input, "My Battery Project");
    expect(input).toHaveValue("My Battery Project");
  });

  it("submit with empty name shows validation error", async () => {
    renderModal({ open: true, onClose, onCreated });

    const submitBtn = screen.getByRole("button", { name: "Create Project" });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText("Project name is required.")).toBeInTheDocument();
    });
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  it("successful submit calls createProject with name + application", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "new-id" });

    renderModal({ open: true, onClose, onCreated });

    const input = screen.getByLabelText("Project name");
    await user.type(input, "Test Project");
    await user.selectOptions(
      screen.getByLabelText("Application"),
      "telecom",
    );

    const submitBtn = screen.getByRole("button", { name: "Create Project" });
    await user.click(submitBtn);

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith("Test Project", {
        application: "telecom",
      });
    });
  });

  it("onCreated called with project ID on success", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "created-123" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "A Project");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith("created-123");
    });
  });

  // #39: when onCreated is provided, onClose must NOT be called on successful
  // submit — the caller is navigating away and double-firing causes a trailing
  // router.push("/") that beats the intended /projects/{id} push.
  it("onClose suppressed on successful submit when onCreated is provided (#39)", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "abc-123" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Route Test");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith("abc-123");
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  // #39: when onCreated is NOT provided (pure-modal overlay use), onClose
  // must still fire so the modal hides itself.
  it("onClose fires on successful submit when onCreated is absent (#39)", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "abc-123" });

    renderModal({ open: true, onClose });

    await user.type(screen.getByLabelText("Project name"), "Standalone");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("ESC key calls onClose", () => {
    renderModal({ open: true, onClose, onCreated });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("backdrop click calls onClose", () => {
    renderModal({ open: true, onClose, onCreated });
    // The backdrop is the dialog div — click it directly (not its children)
    const backdrop = screen.getByRole("dialog");
    // fireEvent.click dispatches on the element itself, so target === currentTarget
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalled();
  });

  // BUG-FIX-147: country selector + region forwarding to createProject
  it("renders country selector with at least an Australia option", () => {
    renderModal({ open: true, onClose, onCreated });
    const select = screen.getByLabelText(/Country/) as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).toContain("AU");
  });

  it("forwards country='AU' to createProject when selected", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "au-1" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "AU Project");
    await user.selectOptions(screen.getByLabelText(/Country/), "AU");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith(
        "AU Project",
        expect.objectContaining({ country: "AU" }),
      );
    });
  });

  it("forwards region when set alongside country", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "au-2" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "AU Project");
    await user.selectOptions(screen.getByLabelText(/Country/), "AU");
    // Region input is conditionally rendered after country selection
    const regionInput = await screen.findByLabelText(/Region/);
    await user.type(regionInput, "Victoria");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith(
        "AU Project",
        expect.objectContaining({ country: "AU", region: "Victoria" }),
      );
    });
  });

  it("omits country/region from createProject when none selected", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "no-country" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Plain Project");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      // EBATT-957: the application now defaults to empty ("Not specified"), so
      // a bare create sends no application key at all.
      expect(mockCreateProject).toHaveBeenCalledWith("Plain Project", {});
    });
  });

  // EBATT-957 §4.6: the application select defaults to the empty "Not specified"
  // option; a chosen application is sent, and reopening the modal resets it.
  it("opens with the Not specified application selected (EBATT-957)", () => {
    renderModal({ open: true, onClose, onCreated });

    const select = screen.getByLabelText("Application") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(select.selectedOptions[0]?.textContent).toBe("Not specified");
  });

  it("sends application when Telecom / BTS is selected (EBATT-957)", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "telecom-id" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Telecom Project");
    await user.selectOptions(
      screen.getByLabelText("Application"),
      "telecom",
    );
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(mockCreateProject).toHaveBeenCalledWith("Telecom Project", {
        application: "telecom",
      });
    });
  });

  it("resets a chosen application to Not specified when reopened (EBATT-957)", async () => {
    const user = userEvent.setup();
    const { rerender } = renderModal({ open: true, onClose, onCreated });

    await user.selectOptions(
      screen.getByLabelText("Application"),
      "telecom",
    );
    expect(
      (screen.getByLabelText("Application") as HTMLSelectElement).value,
    ).toBe("telecom");

    const element = (open: boolean): React.ReactElement => (
      <ToastProvider>
        <ProjectCreateModal open={open} onClose={onClose} onCreated={onCreated} />
      </ToastProvider>
    );
    rerender(element(false));
    rerender(element(true));

    expect(
      (screen.getByLabelText("Application") as HTMLSelectElement).value,
    ).toBe("");
  });

  it("submit button disabled during submission", async () => {
    const user = userEvent.setup();
    // Never-resolving promise to keep submitting state
    mockCreateProject.mockReturnValueOnce(new Promise(() => {}));

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Slow Project");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Creating..." })).toBeDisabled();
    });
  });

  // --- EBATT-498 Sprint 1 ---------------------------------------------------
  // The `submitting` latch was set at :110 and cleared in exactly one place —
  // the catch — so on the success path it stayed true for as long as the modal
  // remained mounted, leaving the header X and the footer Cancel dead.

  // T1 (red before): the latch is released once the create settles.
  it("EBATT-498 T1: clears the submitting latch on the success path", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "t1-id" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Latch Test");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith("t1-id");
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Create Project" }),
      ).toBeEnabled();
    });
    expect(
      screen.queryByRole("button", { name: "Creating..." }),
    ).not.toBeInTheDocument();
  });

  // T2 (red before): the header X is never disabled — before this sprint it had
  // no accessible name at all, so the query itself could not resolve.
  it("EBATT-498 T2: the header Close control stays enabled during an in-flight create", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockReturnValueOnce(new Promise(() => {}));

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "In Flight");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Creating..." })).toBeDisabled();
    });
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
  });

  // T3 (red before): the footer Cancel stays enabled in flight AND still closes.
  // Note (spec §2): cancelling mid-flight does not abort the server-side insert —
  // the project is still created. "Safe" here means no corruption, not no project.
  it("EBATT-498 T3: Cancel stays enabled during an in-flight create and still calls onClose", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockReturnValueOnce(new Promise(() => {}));

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "In Flight");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Creating..." })).toBeDisabled();
    });

    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toBeEnabled();
    await user.click(cancel);
    expect(onClose).toHaveBeenCalled();
  });

  // T4: the create is confirmed. The toast list is portalled to document.body
  // behind a mounted effect (ToastProvider.tsx:60-64, :92-101), so this must be
  // a `screen.*` query inside waitFor.
  it("EBATT-498 T4: raises a success toast naming the created project", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockResolvedValueOnce({ id: "t4-id" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Toasted Project");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(screen.getByText("Project created")).toBeInTheDocument();
    });
    expect(screen.getByText("Toasted Project")).toBeInTheDocument();
  });

  // T7 (regression): the catch path is unchanged — error banner shown and the
  // submit button re-enabled.
  it("EBATT-498 T7: a failed create still shows the error and re-enables submit", async () => {
    const user = userEvent.setup();
    mockCreateProject.mockRejectedValueOnce(new Error("Project code in use."));

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Doomed Project");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(screen.getByText("Project code in use.")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Create Project" })).toBeEnabled();
    expect(onCreated).not.toHaveBeenCalled();
  });

  // T8 (red before): releasing the latch re-enables the submit button while the
  // modal is STILL MOUNTED — on /projects/new `onCreated` is only a
  // router.push (ProjectCreatePageClient.tsx:14-19), there is no loading.tsx
  // under src/app to swap in, and the form is never reset (the reset effect
  // keys on [open], which is the constant `true` on that route). Without a
  // re-entry guard the second click creates a SECOND project row —
  // project_contexts has no name-uniqueness index. Note this is deliberately
  // NOT fixed by re-disabling the button: T1 asserts it is enabled.
  it("EBATT-498 T8: a second submit after a successful create is a no-op", async () => {
    const user = userEvent.setup();
    // Not `...Once`: an unguarded second call would resolve too, so this test
    // fails on the call count, not on an undefined `project`.
    mockCreateProject.mockResolvedValue({ id: "t8-id" });

    renderModal({ open: true, onClose, onCreated });

    await user.type(screen.getByLabelText("Project name"), "Double Clicked");
    await user.click(screen.getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(onCreated).toHaveBeenCalledWith("t8-id");
    });
    // The modal is still mounted and the button is live again (T1).
    const submit = screen.getByRole("button", { name: "Create Project" });
    expect(submit).toBeEnabled();

    await user.click(submit);

    expect(mockCreateProject).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });
});
