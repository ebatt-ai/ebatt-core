// @vitest-environment jsdom
/**
 * EBATT-277 Sprint 2 — AuthRequiredCard + getToolCard routing (#241).
 *
 * Acceptance (spec §5 Sprint 2):
 *  1. AuthRequiredCard renders the sign-in message and a link to /auth/login.
 *  2. getToolCard("checkActiveWorkflow", <authRequired result>) routes to the
 *     AuthRequiredCard (NOT ErrorCard, NOT WorkflowProgressCard).
 *  3. A normal checkActiveWorkflow result still routes to WorkflowProgressCard
 *     (no regression).
 *
 * EBATT-BUGFIX-2311 (#2311) — the card's screen-reader label (the shell's
 * `sr-only` text) names the tool that produced the result, as its
 * TOOL_DISPLAY_NAMES label where one exists; for the `explainUnavailableTool`
 * stub it names the tool the model asked for, else "Sign-in required".
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { AuthRequiredCard } from "../auth-required-card";
import { buildAuthRequiredResult } from "@/lib/ai/tools/auth-required";
import { getToolCard } from "../../ToolResultCard";
import { WorkflowProgressCard } from "../workflow-progress-cards";
import ToolResultCard from "../../ToolResultCard";
import { SIGN_IN_REQUIRED_LABEL } from "../auth-required-card";

afterEach(() => {
  cleanup();
});

describe("AuthRequiredCard (EBATT-277 Sprint 2)", () => {
  it("renders the sign-in message and a link to /auth/login", () => {
    render(<AuthRequiredCard data={buildAuthRequiredResult("resume your project")} />);

    expect(
      screen.getByText(/sign in or create an account to resume your project/i),
    ).toBeInTheDocument();

    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/auth/login");
  });

  it("getToolCard routes an authRequired result to the AuthRequiredCard", () => {
    const card = getToolCard(
      "checkActiveWorkflow",
      buildAuthRequiredResult("resume your project"),
    );
    // Routes to the sign-in card, not ErrorCard / WorkflowProgressCard.
    expect(card.type).toBe(AuthRequiredCard);

    // And the rendered DOM is the auth-required card (testIdPrefix shell).
    render(card);
    expect(screen.getByTestId("auth-required-card-shell")).toBeInTheDocument();
  });

  it("a normal checkActiveWorkflow result still routes to WorkflowProgressCard (no regression)", () => {
    const card = getToolCard("checkActiveWorkflow", { hasActiveWorkflow: false });
    expect(card.type).toBe(WorkflowProgressCard);
    expect(card.type).not.toBe(AuthRequiredCard);
  });
});

/** The sign-in card shell's screen-reader label (ToolCardShell renders `toolName` as `sr-only`). */
function srLabel(container: HTMLElement): string | null | undefined {
  return container.querySelector('[data-testid="auth-required-card-shell"] .sr-only')?.textContent;
}

/** The anon-lane stub result for assessDesignRisk, as `unavailableToolResult("anon", "assessDesignRisk")` builds it. */
const STUB_OUT = {
  ...buildAuthRequiredResult("use assessDesignRisk"),
  message: "Sign in, then open or create a project, to use assessDesignRisk.",
};

describe("sign-in card screen-reader label (#2311)", () => {
  it("(a) should label checkActiveWorkflow's sign-in card with that tool's display name", () => {
    const { container } = render(
      getToolCard("checkActiveWorkflow", buildAuthRequiredResult("resume your project")),
    );
    expect(srLabel(container)).toBe("Checking for active workflow");
  });

  it("(b1) should label another tool's sign-in card with its raw name when it has no display name", () => {
    const { container } = render(
      getToolCard("getProjectSummary", buildAuthRequiredResult("view the project summary")),
    );
    expect(srLabel(container)).toBe("getProjectSummary");
  });

  it("(b2) should label another tool's sign-in card with its display name", () => {
    const { container } = render(
      getToolCard("generateInstallationDocs", buildAuthRequiredResult("generate installation documentation")),
    );
    expect(srLabel(container)).toBe("Generating installation documentation");
  });

  it("(c1) should name the requested tool from the part input for the explainUnavailableTool stub, with visible text unchanged", () => {
    const { container } = render(
      <ToolResultCard
        toolName="explainUnavailableTool"
        state="output-available"
        args={{ toolName: "assessDesignRisk" }}
        output={STUB_OUT}
      />,
    );
    const label = srLabel(container);
    expect(label).toBe("Assessing design risk");
    expect(label).not.toContain("explainUnavailableTool");
    expect(label).not.toContain("checkActiveWorkflow");

    expect(screen.getByText("SIGN IN")).toBeInTheDocument();
    expect(screen.getByText("Sign in to continue")).toBeInTheDocument();
    expect(
      screen.getByText("Sign in, then open or create a project, to use assessDesignRisk."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in or create an account" })).toHaveAttribute(
      "href",
      "/auth/login",
    );
  });

  it("(c2) should name the requested tool from the stub's blockedAction when there is no part input", () => {
    const { container } = render(getToolCard("explainUnavailableTool", STUB_OUT));
    expect(srLabel(container)).toBe("Assessing design risk");
  });

  it("(c3) should fall back to the neutral label when the stub result names no tool", () => {
    const { container } = render(
      getToolCard("explainUnavailableTool", buildAuthRequiredResult("resume your project"), {}),
    );
    expect(srLabel(container)).toBe("Sign-in required");
    expect(SIGN_IN_REQUIRED_LABEL).toBe("Sign-in required");
  });

  it("(c4) should never name the stub itself or accept a non-identifier requested name", () => {
    const { container } = render(
      getToolCard(
        "explainUnavailableTool",
        buildAuthRequiredResult("use explainUnavailableTool"),
        { toolName: "<b>x</b>" },
      ),
    );
    expect(srLabel(container)).toBe("Sign-in required");
  });
});
