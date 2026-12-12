// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useSearchParams: vi.fn(),
  useRouter: vi.fn(),
  usePathname: vi.fn(),
}));

import { ToastProvider, useToast } from "@/components/ui/ToastProvider";
import { ToastProviderClient } from "@/components/ui/ToastProviderClient";
import { Toast } from "@/components/ui/Toast";
import { ToastFromQuery } from "@/components/ui/ToastFromQuery";
import { useSearchParams, useRouter, usePathname } from "next/navigation";

const mockUseSearchParams = useSearchParams as ReturnType<typeof vi.fn>;
const mockUseRouter = useRouter as ReturnType<typeof vi.fn>;
const mockUsePathname = usePathname as ReturnType<typeof vi.fn>;

function makeSearchParams(params: Record<string, string | null>) {
  return { get: (key: string) => params[key] ?? null };
}

function makeRouter(overrides: Record<string, unknown> = {}) {
  return {
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    ...overrides,
  };
}

function Wrapper({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}

function Firer({ method }: { method: "ok" | "warn" | "fault" | "info" }) {
  const toast = useToast();
  return (
    <button data-testid="fire" onClick={() => toast[method]("Test toast")}>
      Fire
    </button>
  );
}

beforeEach(() => {
  mockUseSearchParams.mockReturnValue(makeSearchParams({}));
  mockUseRouter.mockReturnValue(makeRouter());
  mockUsePathname.mockReturnValue("/");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Toast", () => {
  it("should_render_toast_with_role_status_for_ok_variant", () => {
    render(
      <Toast id="1" variant="ok" title="All good" onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("should_render_toast_with_role_status_for_warn_variant", () => {
    render(
      <Toast id="2" variant="warn" title="Warning" onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("should_render_toast_with_role_status_for_info_variant", () => {
    render(
      <Toast id="3" variant="info" title="Info" onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("should_render_toast_with_role_alert_for_fault_variant", () => {
    render(
      <Toast id="4" variant="fault" title="Error" onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("should_render_body_paragraph_when_body_prop_provided", () => {
    render(
      <Toast
        id="5"
        variant="ok"
        title="Saved"
        body="Your changes have been saved."
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByText("Your changes have been saved.")).toBeInTheDocument();
  });
});

describe("ToastProvider", () => {
  it("should_call_useToast_methods_and_append_to_queue", () => {
    render(
      <Wrapper>
        <Firer method="ok" />
      </Wrapper>,
    );
    fireEvent.click(screen.getByTestId("fire"));
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("should_auto_dismiss_after_durationMs", () => {
    vi.useFakeTimers();

    function FiredOk() {
      const toast = useToast();
      return (
        <button
          data-testid="fire-ok"
          onClick={() => toast.ok("Auto dismiss")}
        >
          Fire
        </button>
      );
    }

    render(
      <Wrapper>
        <FiredOk />
      </Wrapper>,
    );

    fireEvent.click(screen.getByTestId("fire-ok"));
    expect(screen.getByRole("status")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(4001);
    });

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("should_dismiss_immediately_when_close_button_clicked", () => {
    render(
      <Wrapper>
        <Firer method="ok" />
      </Wrapper>,
    );
    fireEvent.click(screen.getByTestId("fire"));
    expect(screen.getByRole("status")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("should_not_render_close_button_when_dismissible_is_false", () => {
    render(
      <Toast
        id="6"
        variant="ok"
        title="No close"
        dismissible={false}
        onDismiss={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Dismiss" }),
    ).not.toBeInTheDocument();
  });
});

describe("ToastFromQuery", () => {
  it("should_fire_useToast_once_from_ToastFromQuery_when_valid_param_present", () => {
    mockUseSearchParams.mockReturnValue(
      makeSearchParams({ toast: "ok", t: "Saved" }),
    );

    render(
      <Wrapper>
        <ToastFromQuery />
      </Wrapper>,
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("should_strip_query_params_via_router_replace_after_firing", () => {
    const mockReplace = vi.fn();
    mockUseSearchParams.mockReturnValue(
      makeSearchParams({ toast: "ok", t: "Saved" }),
    );
    mockUseRouter.mockReturnValue(makeRouter({ replace: mockReplace }));
    mockUsePathname.mockReturnValue("/dashboard");

    render(
      <Wrapper>
        <ToastFromQuery />
      </Wrapper>,
    );

    expect(mockReplace).toHaveBeenCalledWith("/dashboard");
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it("should_not_fire_again_on_subsequent_renders", () => {
    mockUseSearchParams.mockReturnValue(
      makeSearchParams({ toast: "ok", t: "ReFireTest" }),
    );

    const { rerender } = render(
      <Wrapper>
        <ToastFromQuery />
      </Wrapper>,
    );

    expect(screen.getAllByRole("status")).toHaveLength(1);

    rerender(
      <Wrapper>
        <ToastFromQuery />
      </Wrapper>,
    );

    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("should_ignore_invalid_toast_param_values", () => {
    mockUseSearchParams.mockReturnValue(
      makeSearchParams({ toast: "evil_xss", t: "Injected" }),
    );

    render(
      <Wrapper>
        <ToastFromQuery />
      </Wrapper>,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("should_not_fire_when_no_toast_param_present", () => {
    mockUseSearchParams.mockReturnValue(makeSearchParams({}));

    render(
      <Wrapper>
        <ToastFromQuery />
      </Wrapper>,
    );

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("ToastProviderClient", () => {
  it("should_render_children_through_ToastProviderClient_wrapper", () => {
    render(
      <ToastProviderClient>
        <p data-testid="child">Hello</p>
      </ToastProviderClient>,
    );
    expect(screen.getByTestId("child")).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();
  });
});
