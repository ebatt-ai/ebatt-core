// @vitest-environment jsdom
/**
 * EBATT-559 Sprint 2 (#1239 part 3) — a project-chat tool that did not compute because a model
 * value differs from the project's saved sizing basis returns `needsConfirmation`; the user must
 * be asked, with no result card and no footer actions.
 *
 * Renders the REAL `ToolResultCard` and builds outputs with the REAL `confirmationRequest`.
 * Reply texts are literals so a wording drift fails here (they equal Sprint 1's T7 strings).
 *  T9  calculateIEEE485 + needsConfirmation: the card, not the IEEE 485 card, no basis note, no footer.
 *  T10 Use: sends the exact reply once, then both buttons disable.
 *  T11 Keep: sends the exact reply once.
 *  T12 no ChatActionProvider: renders with both buttons disabled, no throw.
 *  T13 getActionsForTool returns [] for needsConfirmation; a computed result keeps its 3 actions.
 *  T14 recommendProjectBatteries + two overrides: the card with two rows, not BatteryRecommendationCard.
 *  T15 EBATT-972: hasLaterUserTurn=true → "Answered", data-answered="true", both buttons disabled, no send.
 *  T16 EBATT-972: hasLaterUserTurn=false → "Not calculated", existing copy, buttons enabled.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import ToolResultCard from "@/components/ai/ToolResultCard";
import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { confirmationRequest } from "@/lib/ai/tools/held-input-model-facing";
import { getActionsForTool } from "@/components/ai/cards/tool-action-footer";

afterEach(cleanup);

const USE_25 = "Use sizing temperature 25 °C for this calculation";
const KEEP_15 = "Keep the project's sizing temperature 15 °C";
const T_25 = confirmationRequest([{ key: "temperature", project: 15, proposed: 25 }]);
const TWO = confirmationRequest([
  { key: "dcVoltage", project: 108, proposed: 125 },
  { key: "backupDuration", project: { hours: 8, minutes: 0 }, proposed: { hours: 4, minutes: 0 } },
]);

function renderCard(
  toolName: string,
  output: unknown,
  sendMessage?: () => Promise<void>,
  hasLaterUserTurn?: boolean,
): void {
  const card = (
    <ToolResultCard
      toolName={toolName}
      state="output-available"
      args={{}}
      output={output}
      hasLaterUserTurn={hasLaterUserTurn}
    />
  );
  render(sendMessage ? <ChatActionProvider value={{ sendMessage, isAuthenticated: true }}>{card}</ChatActionProvider> : card);
}

describe("EBATT-559 OverrideConfirmationCard under ToolResultCard", () => {
  it("T9: should render the confirmation card instead of the IEEE 485 result, with no note and no footer", () => {
    renderCard("calculateIEEE485", T_25, vi.fn(async () => {}));
    expect(screen.getByTestId("override-confirmation-card")).toBeInTheDocument();
    const row = screen.getByTestId("override-row-temperature");
    expect(row).toHaveTextContent("sizing temperature");
    expect(row).toHaveTextContent("15 °C");
    expect(row).toHaveTextContent("25 °C");
    expect(screen.queryByTestId("ieee485-accuracy-notice-calc-card")).toBeNull();
    expect(screen.queryByTestId("project-basis-note")).toBeNull();
    expect(screen.queryByRole("button", { name: "Optimize Room Layout" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Request Quote" })).toBeNull();
    expect(screen.getByRole("button", { name: USE_25 })).toBeEnabled();
    expect(screen.getByRole("button", { name: KEEP_15 })).toBeEnabled();
  });

  it("T10: should send the exact Use reply once and then disable both buttons", () => {
    const sendMessage = vi.fn(async () => {});
    renderCard("calculateIEEE485", T_25, sendMessage);
    fireEvent.click(screen.getByTestId("override-confirm-use"));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(USE_25);
    expect(screen.getByTestId("override-confirm-use")).toBeDisabled();
    expect(screen.getByTestId("override-confirm-keep")).toBeDisabled();
    fireEvent.click(screen.getByTestId("override-confirm-use"));
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("T11: should send the exact Keep reply once", () => {
    const sendMessage = vi.fn(async () => {});
    renderCard("calculateIEEE485", T_25, sendMessage);
    fireEvent.click(screen.getByTestId("override-confirm-keep"));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(KEEP_15);
  });

  it("T12: should render with both buttons disabled when there is no ChatActionProvider", () => {
    expect(() => renderCard("calculateIEEE485", T_25)).not.toThrow();
    expect(screen.getByTestId("override-confirmation-card")).toBeInTheDocument();
    expect(screen.getByTestId("override-confirm-use")).toBeDisabled();
    expect(screen.getByTestId("override-confirm-keep")).toBeDisabled();
  });

  it("T14: should render the card with two rows for recommendProjectBatteries, not BatteryRecommendationCard", () => {
    renderCard("recommendProjectBatteries", TWO, vi.fn(async () => {}));
    expect(screen.getByTestId("override-confirmation-card")).toBeInTheDocument();
    expect(screen.getByTestId("override-row-dcVoltage")).toHaveTextContent("system voltage");
    const duration = screen.getByTestId("override-row-backupDuration");
    expect(duration).toHaveTextContent("8 h 0 min");
    expect(duration).toHaveTextContent("4 h 0 min");
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.queryByText("recommendBatteries")).toBeNull();
  });

  it("T15: should render answered and inert when a later user turn exists", () => {
    const sendMessage = vi.fn(async () => {});
    renderCard("calculateIEEE485", T_25, sendMessage, true);
    expect(screen.getByText("Answered")).toBeInTheDocument();
    expect(
      screen.getByText(
        "A later message was sent after this value check, so these options are no longer active.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("override-confirmation-card")).toHaveAttribute("data-answered", "true");
    expect(screen.getByTestId("override-confirm-use")).toBeDisabled();
    expect(screen.getByTestId("override-confirm-keep")).toBeDisabled();
    fireEvent.click(screen.getByTestId("override-confirm-use"));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("T16: should stay active with the existing copy when there is no later user turn", () => {
    renderCard("calculateIEEE485", T_25, vi.fn(async () => {}), false);
    expect(screen.getByText("Not calculated")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This differs from the project's saved value. Which should this calculation use?",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("override-confirmation-card")).toHaveAttribute("data-answered", "false");
    expect(screen.getByTestId("override-confirm-use")).toBeEnabled();
    expect(screen.getByTestId("override-confirm-keep")).toBeEnabled();
  });
});

describe("EBATT-559 ToolActionFooter on needsConfirmation", () => {
  it("T13: should return no actions for a needsConfirmation output and keep a computed result's actions", () => {
    expect(getActionsForTool("calculateIEEE485", {}, T_25)).toEqual([]);
    expect(getActionsForTool("calculateIEEE485", {}, { requiredCapacityAh: 320 })).toHaveLength(3);
  });
});
