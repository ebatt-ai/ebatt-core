// @vitest-environment jsdom
/**
 * EBATT-714 Sprint 4–6 — QueueList (spec §5 Sprint 4 cases 3–4, Sprint 6 case 6). Presentational
 * only: a `ReviewQueue` literal is supplied and no fetch runs. Every status word asserted here is
 * the row's stored `reviewStatus`, verbatim (§4.7 binding rule; no synthesis). Sprint 6 adds the
 * per-row checkbox, which reports the row object (the shell keeps that snapshot).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ReviewQueue, ReviewQueueRow } from "@/lib/catalogue-review/queue";
import QueueList from "@/app/admin-catalogue-review/QueueList";

const LAPSE_SENTENCE = "Review lapsed: an attested value changed after the last review";

function row(
  id: string,
  name: string,
  reviewStatus: string,
  manufacturerId: string | null,
  brandName: string | null,
  lapsed = false,
): ReviewQueueRow {
  return { id, name, brand: { manufacturerId, name: brandName }, reviewStatus, lapsed, attested: {}, latestReview: null };
}

function queueOf(rows: ReviewQueueRow[], total = rows.length): ReviewQueue {
  return {
    table: "power_components",
    label: "Power components",
    status: "unreviewed",
    columns: [],
    total,
    limit: 50,
    offset: 0,
    brands: [],
    rows,
    counts: [],
    actionRowsMax: 25,
    sets: [],
  };
}

afterEach(cleanup);

describe("QueueList (EBATT-714)", () => {
  it("should group consecutive rows of one brand under headings in server order", () => {
    const queue = queueOf([
      row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells"),
      row("a2", "Alpha two", "unreviewed", "m-1", "Alpha Cells"),
      row("b1", "Beta one", "flagged", "m-2", "Beta Power"),
      row("n1", "No brand one", "unreviewed", null, null),
    ]);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} />);
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(["Alpha Cells (2)", "Beta Power (1)", "No manufacturer (1)"]);
  });

  it("should show each row's stored reviewStatus verbatim", () => {
    const queue = queueOf([
      row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells"),
      row("b1", "Beta one", "flagged", "m-2", "Beta Power"),
    ]);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} />);
    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("unreviewed");
    expect(items[1]).toHaveTextContent("flagged");
  });

  it("should show the lapse sentence only for a row whose latest record is a lapse", () => {
    const queue = queueOf([
      row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells", true),
      row("a2", "Alpha two", "unreviewed", "m-1", "Alpha Cells", false),
    ]);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} />);
    expect(screen.getAllByText(LAPSE_SENTENCE)).toHaveLength(1);
  });

  it("should say no rows match and render no heading for an empty page", () => {
    render(<QueueList queue={queueOf([])} openId={null} onOpen={() => undefined} />);
    expect(screen.getByText("No rows match this filter.")).toBeInTheDocument();
    expect(screen.queryAllByRole("heading", { level: 2 })).toEqual([]);
  });

  it("should call onOpen with the clicked row id and mark it Opened", () => {
    const onOpen = vi.fn();
    const queue = queueOf([
      row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells"),
      row("b1", "Beta one", "flagged", "m-2", "Beta Power"),
    ]);
    const { rerender } = render(<QueueList queue={queue} openId={null} onOpen={onOpen} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Open" })[1]);
    expect(onOpen).toHaveBeenCalledWith("b1");
    rerender(<QueueList queue={queue} openId="b1" onOpen={onOpen} />);
    expect(screen.getByRole("button", { name: "Opened" })).toHaveAttribute("aria-pressed", "true");
  });

  it("should never synthesize a status word or offer a select-all control", () => {
    const queue = queueOf([
      row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells"),
      row("b1", "Beta one", "flagged", "m-2", "Beta Power"),
    ]);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} />);
    expect(screen.queryByText(/verified/i)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/select all/i)).toBeNull();
  });

  it("should render the A3(c) series line from rows.length and total", () => {
    const queue = queueOf([row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells")], 40);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} />);
    expect(screen.getByText("Showing 1 of 40 rows; narrow by manufacturer.")).toBeInTheDocument();
  });

  it("should tick a row through onToggle with the row object, not its id", () => {
    const onToggle = vi.fn();
    const first = row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells");
    const queue = queueOf([first, row("b1", "Beta one", "flagged", "m-2", "Beta Power")]);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} selected={new Set<string>()} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Alpha one" }));
    expect(onToggle).toHaveBeenCalledWith(first);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("should show a ticked box and disable the unticked ones when the selection is full", () => {
    const queue = queueOf([row("a1", "Alpha one", "unreviewed", "m-1", "Alpha Cells"), row("b1", "Beta one", "flagged", "m-2", "Beta Power")]);
    render(<QueueList queue={queue} openId={null} onOpen={() => undefined} selected={new Set(["a1"])} onToggle={() => undefined} selectionFull />);
    expect(screen.getByRole("checkbox", { name: "Select Alpha one" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Alpha one" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Select Beta one" })).toBeDisabled();
    expect(screen.queryByText(/select all/i)).toBeNull();
  });
});
