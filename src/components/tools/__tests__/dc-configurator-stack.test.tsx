// @vitest-environment jsdom
/**
 * DcConfiguratorStack — the shared single-scroll DC configurator form
 * (2026-08-14 flatten). The load-bearing contract:
 *
 *  1. Co-visibility: the load table AND the environment form (voltage select
 *     included) render in ONE pass with zero interactions — the property the
 *     old CalculatorShell stepper violated ("no voltage field" report).
 *  2. The recommend button keeps the byte-pinned labels and the three-way
 *     disabled gate (e2e/fixtures/dcsc-gate-state.ts classifies exactly this).
 *  3. showSignInHint gates the drawer-only inline hint; the standalone page
 *     uses its right-panel CTA instead and must not get a second affordance.
 *  4. formError / recommend-error / children slots render where the two
 *     pre-flatten consumers rendered them.
 *
 * Real leaf components, no hook mock — the stack takes state as a prop, so a
 * hand-built DcConfiguratorState drives every case deterministically.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { defaultFormState } from "@/lib/dc-systems/configurator-form";
import type { DcConfiguratorState } from "@/hooks/useDcConfiguratorState";
import { DcConfiguratorStack } from "@/components/tools/DcConfiguratorStack";

afterEach(cleanup);

function mkState(overrides: Partial<DcConfiguratorState> = {}): DcConfiguratorState {
  return {
    form: defaultFormState(),
    patchForm: vi.fn(),
    setLoads: vi.fn(),
    addLoadRow: vi.fn(),
    removeLoadRow: vi.fn(),
    markContinuous: vi.fn(),
    validation: { valid: true, loadErrors: {}, envErrors: {}, formError: null },
    auth: "authenticated",
    requirement: null,
    requirementStatus: "idle",
    recommendation: null,
    recommendStatus: "idle",
    errorMessage: null,
    runRecommend: vi.fn(async () => {}),
    ...overrides,
  };
}

describe("DcConfiguratorStack — shared single-scroll form", () => {
  it("renders the load table and the environment form (voltage select) together with zero interactions", () => {
    render(<DcConfiguratorStack state={mkState()} />);
    expect(document.getElementById("dc-load-power-1")).toBeInTheDocument();
    const voltage = document.getElementById("dc-env-voltage");
    expect(voltage).toBeInTheDocument();
    expect(voltage).toBeInstanceOf(HTMLSelectElement);
    expect(
      screen.getByRole("button", { name: "Get recommendations" }),
    ).toBeInTheDocument();
  });

  it("keeps the three-way disabled gate: auth, validation, loading", () => {
    const { unmount } = render(
      <DcConfiguratorStack state={mkState({ auth: "unauthenticated" })} />,
    );
    expect(screen.getByRole("button", { name: "Get recommendations" })).toBeDisabled();
    unmount();

    const invalid = render(
      <DcConfiguratorStack
        state={mkState({
          validation: {
            valid: false,
            loadErrors: {},
            envErrors: {},
            formError: "Power is required",
          },
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Get recommendations" })).toBeDisabled();
    expect(screen.getByText("Power is required")).toBeInTheDocument();
    invalid.unmount();

    // Loading: the byte-pinned U+2026 label, still disabled.
    render(<DcConfiguratorStack state={mkState({ recommendStatus: "loading" })} />);
    expect(
      screen.getByRole("button", { name: "Getting recommendations…" }),
    ).toBeDisabled();
  });

  it("fires runRecommend on click when the gate is open", () => {
    const state = mkState();
    render(<DcConfiguratorStack state={state} />);
    const button = screen.getByRole("button", { name: "Get recommendations" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(state.runRecommend).toHaveBeenCalledTimes(1);
  });

  it("shows the inline sign-in hint only when showSignInHint AND unauthenticated", () => {
    const hint = "Sign in to run the sizing recommendation.";

    const a = render(
      <DcConfiguratorStack state={mkState({ auth: "unauthenticated" })} showSignInHint />,
    );
    expect(screen.getByText(hint)).toBeInTheDocument();
    a.unmount();

    // Authenticated: no hint even with the prop.
    const b = render(<DcConfiguratorStack state={mkState()} showSignInHint />);
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    b.unmount();

    // Prop omitted (the standalone page): no inline hint — the page's
    // right-panel CTA is the only sign-in affordance.
    render(<DcConfiguratorStack state={mkState({ auth: "unauthenticated" })} />);
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  });

  it("renders the recommend error line and the children slot under the button", () => {
    render(
      <DcConfiguratorStack
        state={mkState({ recommendStatus: "error", errorMessage: "Recommendation failed (500)" })}
      >
        <p>guard message</p>
      </DcConfiguratorStack>,
    );
    expect(screen.getByText("Recommendation failed (500)")).toBeInTheDocument();
    expect(screen.getByText("guard message")).toBeInTheDocument();
  });
});
