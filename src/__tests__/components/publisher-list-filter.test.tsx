// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 2: the list filter.
 *
 * The route re-validates; these cases pin the query it receives (absent keys for
 * blanks), the option list and the local positive-integer check.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherListFilter from "@/components/publisher/PublisherListFilter";
import type { PublisherListQuery } from "@/lib/dc-systems/publisher-console-client";

afterEach(cleanup);

function renderFilter(
  query: PublisherListQuery,
  onApply: (next: PublisherListQuery) => void,
): void {
  render(<PublisherListFilter query={query} onApply={onApply} />);
}

describe("PublisherListFilter (EBATT-680 Sprint 2)", () => {
  it("applies status, voltage and code as one query", () => {
    const onApply = vi.fn();
    renderFilter({ status: "live" }, onApply);

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "all" } });
    fireEvent.change(screen.getByLabelText("Battery voltage"), { target: { value: "48" } });
    fireEvent.change(screen.getByLabelText("System code"), { target: { value: "PB-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith({
      status: "all",
      batteryVoltage: 48,
      systemCode: "PB-1",
    });
  });

  it("omits blank keys so the query string carries only status", () => {
    const onApply = vi.fn();
    renderFilter({ status: "live" }, onApply);

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toStrictEqual({ status: "live" });
  });

  it("offers live, all versions and every lifecycle status", () => {
    renderFilter({ status: "live" }, vi.fn());

    const options = within(screen.getByLabelText("Status"))
      .getAllByRole("option")
      .map((option) => option.textContent);

    expect(options).toEqual([
      "Live",
      "All versions",
      "Draft",
      "Pending review",
      "Published",
      "Superseded",
      "Withdrawn",
    ]);
  });

  it("blocks a non-integer or non-positive voltage before calling onApply", () => {
    const onApply = vi.fn();
    renderFilter({ status: "live" }, onApply);

    fireEvent.change(screen.getByLabelText("Battery voltage"), { target: { value: "48.5" } });
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(
      screen.getByText("Battery voltage must be a whole number above 0."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Battery voltage"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(onApply).not.toHaveBeenCalled();
  });
});
