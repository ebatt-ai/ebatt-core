// @vitest-environment jsdom
/**
 * EBATT-902 Sprint 2 — the deletion-log table renders only `DeletionLogView` fields:
 * no email, no name, and no subject id. Dates are rendered as stored, nulls as an em dash.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import AccountDeletionLog from "@/components/admin/AccountDeletionLog";
import type { DeletionLogView } from "@/lib/account-deletion/types";

const ROW: DeletionLogView = {
  id: "ad_test",
  subjectKind: "user",
  status: "complete",
  operatorUserId: "op_test",
  counts: { delete: 5, scrub: 2, keep: 3 },
  overrides: { openOrder: true, unspentCredits: false },
  previewedAt: "2026-12-05T10:00:00.000Z",
  executedAt: null,
  completedAt: "2026-12-05T10:05:00.000Z",
};

afterEach(() => {
  cleanup();
});

describe("AccountDeletionLog", () => {
  it("should render the loading state", () => {
    render(<AccountDeletionLog deletions={[]} loading />);

    expect(screen.getByText("Loading deletions...")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("should render the empty state", () => {
    render(<AccountDeletionLog deletions={[]} loading={false} />);

    expect(screen.getByText("No deletions yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("should render every column and the row's values", () => {
    render(<AccountDeletionLog deletions={[ROW]} loading={false} />);

    for (const heading of [
      "Deletion id",
      "Account type",
      "Status",
      "Delete",
      "Scrub",
      "Keep",
      "Overrides",
      "Previewed",
      "Executed",
      "Completed",
    ]) {
      expect(screen.getByRole("columnheader", { name: heading })).toBeInTheDocument();
    }

    const row = screen.getByRole("row", { name: /ad_test/ });
    expect(row).toHaveTextContent("ad_test");
    expect(row).toHaveTextContent("user");
    expect(row).toHaveTextContent("complete");
    expect(row).toHaveTextContent("5");
    expect(row).toHaveTextContent("2");
    expect(row).toHaveTextContent("3");
    expect(row).toHaveTextContent("open order");
    expect(row).toHaveTextContent("2026-12-05T10:00:00.000Z");
    expect(row).toHaveTextContent("—");
    expect(row).toHaveTextContent("2026-12-05T10:05:00.000Z");
  });

  it("should render both overrides joined and an em dash when neither holds", () => {
    const both = { ...ROW, id: "ad_both", overrides: { openOrder: true, unspentCredits: true } };
    const neither = { ...ROW, id: "ad_neither", overrides: { openOrder: false, unspentCredits: false } };
    render(<AccountDeletionLog deletions={[both, neither]} loading={false} />);

    expect(screen.getByRole("row", { name: /ad_both/ })).toHaveTextContent(
      "open order, credits",
    );
    expect(screen.getByRole("row", { name: /ad_neither/ })).toHaveTextContent("—");
  });

  it("should render no email anywhere in the container", () => {
    render(<AccountDeletionLog deletions={[ROW]} loading={false} />);

    expect(screen.getByTestId("account-deletion-log")).not.toHaveTextContent("@");
  });
});
