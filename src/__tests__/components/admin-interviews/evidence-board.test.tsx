// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 8 — the evidence board (plan §S8.6 8a).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output. Fixtures are full `EvidenceBoard` objects with fixed
 * values; pending calls are hand-resolved promises; no timers, no clock. `server-only` is mocked
 * because case 4 imports the server's own `OD35_NOTE` (A11).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import EvidenceBoard, { NO_VERDICTS_TEXT } from "@/components/admin-interviews/EvidenceBoard";
import { OD35_TARGET_REACHED_SENTENCE, evidenceRequest } from "@/lib/interviews/operator-api";
import { OD35_NOTE } from "@/lib/interviews/evidence-tally";
import type { EvidenceBoard as EvidenceBoardResult, HypothesisTally, Od35Counter } from "@/lib/interviews/evidence-tally";

/** A full Od35Counter with fixed values. */
function counter(overrides: Partial<Od35Counter> = {}): Od35Counter {
  return {
    counted: 1,
    inProduct: 1,
    operatorEntry: 0,
    target: 2,
    guides: ["A3", "A4"],
    responseIds: ["resp-1"],
    distinctRespondents: 1,
    note: "Fixture note.",
    ...overrides,
  };
}

/** A full HypothesisTally with fixed values. */
function tally(overrides: Partial<HypothesisTally> = {}): HypothesisTally {
  return {
    hypothesisId: "H5",
    supports: { responses: 1, organisations: ["Org A"] },
    contradicts: { responses: 0, organisations: [] },
    noEvidence: { responses: 0, organisations: [] },
    ...overrides,
  };
}

function board(overrides: Partial<EvidenceBoardResult> = {}): EvidenceBoardResult {
  return { hypotheses: [tally()], od35: counter(), ...overrides };
}

function ok(result: EvidenceBoardResult) {
  return { ok: true as const, status: 200, result };
}

beforeEach(() => {
  api.send.mockReset();
});

afterEach(cleanup);

describe("EBATT-730 Sprint 8 — the evidence board", () => {
  it("case 1: sends exactly evidenceRequest() once on mount", async () => {
    api.send.mockResolvedValue(ok(board()));
    render(<EvidenceBoard />);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send.mock.calls[0][0]).toEqual(evidenceRequest());
  });

  it("case 2: the tally reads 'n of 2', then its split, then the server's note verbatim", async () => {
    api.send.mockResolvedValue(ok(board()));
    render(<EvidenceBoard />);

    const progress = await screen.findByTestId("od35-progress");
    expect(progress).toHaveTextContent("1 of 2");
    expect(progress.parentElement?.textContent).toBe("OD-35 tally: 1 of 2 (guides A3 or A4)");
    expect(screen.getByText(
      "1 counted through a recorded confirming call, 0 through an operator entry; 1 distinct respondents.",
    )).toBeInTheDocument();
    expect(screen.getByText("Fixture note.")).toBeInTheDocument();
    expect(screen.queryByText(OD35_TARGET_REACHED_SENTENCE)).toBeNull();
  });

  it("case 3: A5 — the target sentence shows at and above the target, and lifts nothing", async () => {
    api.send.mockResolvedValue(ok(board({ od35: counter({ counted: 2, inProduct: 2 }) })));
    const first = render(<EvidenceBoard />);
    expect(await screen.findByText(OD35_TARGET_REACHED_SENTENCE)).toBeInTheDocument();
    const text = first.container.textContent ?? "";
    expect(text).not.toMatch(/confirmed/i);
    expect(text).not.toMatch(/\blifted\b/i);
    expect(text).not.toMatch(/OD-35 (is )?met/i);
    cleanup();

    api.send.mockReset();
    api.send.mockResolvedValue(ok(board({ od35: counter({ counted: 3, inProduct: 3 }) })));
    const second = render(<EvidenceBoard />);
    expect(await screen.findByText(OD35_TARGET_REACHED_SENTENCE)).toBeInTheDocument();
    const over = second.container.textContent ?? "";
    expect(over).not.toMatch(/confirmed/i);
    expect(over).not.toMatch(/\blifted\b/i);
    expect(over).not.toMatch(/OD-35 (is )?met/i);
  });

  it("case 4: the server's own note renders as text and says nothing the A5 regexes forbid", async () => {
    api.send.mockResolvedValue(ok(board({ od35: counter({ note: OD35_NOTE }) })));
    const view = render(<EvidenceBoard />);
    expect(await screen.findByText(OD35_NOTE)).toBeInTheDocument();
    const text = view.container.textContent ?? "";
    expect(text).toContain("tally");
    expect(text).toContain("owner's recorded decisions");
    expect(text).not.toMatch(/confirmed/i);
    expect(text).not.toMatch(/\blifted\b/i);
    expect(text).not.toMatch(/OD-35 (is )?met/i);
  });

  it("case 5: the table lists each hypothesis with its responses and organisations per verdict", async () => {
    api.send.mockResolvedValue(ok(board({
      hypotheses: [tally({
        supports: { responses: 2, organisations: ["Org A", "Org B"] },
        contradicts: { responses: 0, organisations: [] },
        noEvidence: { responses: 1, organisations: ["Org C"] },
      })],
    })));
    render(<EvidenceBoard />);

    const table = await screen.findByRole("table");
    const headers = within(table).getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual(["Hypothesis", "Supports", "Contradicts", "No evidence"]);

    const h5 = within(table).getByRole("row", { name: /H5/ });
    const cells = within(h5).getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells).toEqual(["2 (Org A, Org B)", "0", "1 (Org C)"]);
  });

  it("case 6: a 200 with no hypothesis shows the empty message, no table, and still the tally", async () => {
    api.send.mockResolvedValue(ok(board({ hypotheses: [] })));
    render(<EvidenceBoard />);
    expect(await screen.findByText(NO_VERDICTS_TEXT)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByTestId("od35-progress")).toBeInTheDocument();
  });

  it("case 7: while pending only the placeholder shows (A3)", () => {
    api.send.mockReturnValue(new Promise(() => {}));
    render(<EvidenceBoard />);
    expect(screen.getByText("Reading the evidence…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("od35-progress")).toBeNull();
    expect(screen.queryByText(NO_VERDICTS_TEXT)).toBeNull();
  });

  it("case 8: a refusal shows the server's message and no board (A3)", async () => {
    api.send.mockResolvedValue({
      ok: false, status: 403, code: null, message: "Forbidden fixture", details: {},
    });
    render(<EvidenceBoard />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Forbidden fixture");
    expect(screen.queryByText("Reading the evidence…")).toBeNull();
    expect(screen.queryByTestId("od35-progress")).toBeNull();
    expect(screen.queryByText(NO_VERDICTS_TEXT)).toBeNull();
  });

  it("case 9: Reload sends a second identical request and hides the board while pending (A3)", async () => {
    api.send.mockResolvedValueOnce(ok(board()));
    render(<EvidenceBoard />);
    expect(await screen.findByTestId("od35-progress")).toBeInTheDocument();

    api.send.mockReturnValueOnce(new Promise(() => {}));
    await userEvent.click(screen.getByRole("button", { name: "Reload evidence" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1][0]).toEqual(evidenceRequest());
    expect(screen.queryByTestId("od35-progress")).toBeNull();
    expect(screen.getByText("Reading the evidence…")).toBeInTheDocument();
  });

  it("case 10: an earlier read's answer arriving after a later one is ignored", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    api.send.mockReturnValueOnce(first)
      .mockResolvedValueOnce(ok(board({ od35: counter({ counted: 2, inProduct: 2 }) })));
    render(<EvidenceBoard />);

    await userEvent.click(screen.getByRole("button", { name: "Reload evidence" }));
    expect(await screen.findByTestId("od35-progress")).toHaveTextContent("2 of 2");

    resolveFirst(ok(board({ od35: counter({ counted: 0, inProduct: 0 }) })));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.getByTestId("od35-progress")).toHaveTextContent("2 of 2");
  });

  it("case 11: the board is a labelled region whose heading carries the page anchor id", async () => {
    api.send.mockResolvedValue(ok(board()));
    render(<EvidenceBoard />);
    const region = screen.getByRole("region", { name: "Evidence" });
    expect(within(region).getByRole("heading", { name: "Evidence" }))
      .toHaveAttribute("id", "interview-console-evidence");
  });
});
