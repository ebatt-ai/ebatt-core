// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 3 — the answers list (plan §S3.7 6b).
 *
 * Renders ResponseAnswers directly with hand-built rows and full InterviewAnswer fixtures; the
 * component sends no request, so the real operator-api module is imported unmodified. Fixtures are
 * full objects with fixed timestamps; no timers, no clock.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ResponseAnswers from "@/components/admin-interviews/ResponseAnswers";
import { MODEL_SUMMARY_LABEL, type ResponseAnswerRow } from "@/lib/interviews/operator-api";
import type { InterviewAnswer } from "@/lib/interviews/response-types";

function answer(overrides: Partial<InterviewAnswer> = {}): InterviewAnswer {
  return {
    id: "ans-1",
    responseId: "resp-1",
    questionId: "A4.01",
    questionRev: 1,
    disposition: "answered",
    answerText: "We quote in two days",
    structured: null,
    source: "form",
    sourceMessageSeqs: null,
    aiSummary: null,
    aiSummaryModel: null,
    createdAt: "2026-11-10T09:10:00Z",
    updatedAt: "2026-11-10T09:10:00Z",
    ...overrides,
  };
}

function row(overrides: Partial<ResponseAnswerRow> = {}): ResponseAnswerRow {
  return {
    questionId: "A4.01",
    text: "From first call to signed quote",
    tags: [],
    answer: answer(),
    ...overrides,
  };
}

afterEach(cleanup);

describe("EBATT-730 Sprint 3 — ResponseAnswers", () => {
  it("case 1: an answered row quotes the respondent's words and names the source", () => {
    render(<ResponseAnswers rows={[row()]} guideId="A4" />);
    const quote = screen.getByText("We quote in two days");
    expect(quote.tagName).toBe("BLOCKQUOTE");
    expect(screen.getByText("Source: Form")).toBeInTheDocument();
  });

  it("case 2: a model summary renders only after its label, never inside the blockquote", () => {
    render(<ResponseAnswers rows={[row({ answer: answer({ aiSummary: "Quotes fast" }) })]} guideId="A4" />);
    const summary = screen.getByText("Quotes fast");
    const paragraph = summary.closest("p");
    expect(paragraph).not.toBeNull();
    expect(paragraph?.textContent?.startsWith(MODEL_SUMMARY_LABEL)).toBe(true);
    expect(screen.getByText("We quote in two days").textContent).not.toContain("Quotes fast");
  });

  it("case 3: declined and not-applicable answers render their words and no quote", () => {
    render(
      <ResponseAnswers
        rows={[
          row({ questionId: "A4.01", answer: answer({ disposition: "declined", answerText: null }) }),
          row({ questionId: "A4.02", answer: answer({ disposition: "not_applicable", answerText: null }) }),
        ]}
        guideId="A4"
      />,
    );
    expect(screen.getByText("Declined")).toBeInTheDocument();
    expect(screen.getByText("Not applicable")).toBeInTheDocument();
    expect(document.querySelector("blockquote")).toBeNull();
  });

  it("case 4: tags render only on a tagged row", () => {
    render(
      <ResponseAnswers
        rows={[
          row({ questionId: "A4.08", tags: ["H15"] }),
          row({ questionId: "A4.01", tags: [] }),
        ]}
        guideId="A4"
      />,
    );
    expect(screen.getByText("Tags (operator only): H15")).toBeInTheDocument();
    expect(screen.getAllByText(/Tags/)).toHaveLength(1);
  });

  it("case 5: a question with no stored answer reads Not recorded", () => {
    render(<ResponseAnswers rows={[row({ answer: null })]} guideId="A4" />);
    expect(screen.getByText("Not recorded.")).toBeInTheDocument();
  });

  it("case 6: an NS stray row reads Needs-survey question; another guide's stray names the set", () => {
    const stray = row({ questionId: "NS.01", text: null });
    const { rerender } = render(<ResponseAnswers rows={[stray]} guideId="NS" />);
    expect(screen.getByText("NS.01: Needs-survey question")).toBeInTheDocument();

    rerender(<ResponseAnswers rows={[row({ questionId: "A9.99", text: null })]} guideId="A4" />);
    expect(screen.getByText("A9.99: Not in this response's question set.")).toBeInTheDocument();
  });

  it("case 7: rows render as list items in the order given", () => {
    render(
      <ResponseAnswers
        rows={[row({ questionId: "A4.01" }), row({ questionId: "A4.02" }), row({ questionId: "A4.03" })]}
        guideId="A4"
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.textContent?.split(":")[0])).toEqual(["A4.01", "A4.02", "A4.03"]);
  });

  it("case 8: no rows renders the empty message and no list", () => {
    render(<ResponseAnswers rows={[]} guideId="NS" />);
    expect(screen.getByText("No answers recorded.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("case 9: markup in an answer renders as literal text", () => {
    render(<ResponseAnswers rows={[row({ answer: answer({ answerText: "<b>bold</b>" }) })]} guideId="A4" />);
    const quote = screen.getByText("<b>bold</b>");
    expect(quote.textContent).toBe("<b>bold</b>");
    expect(within(quote).queryByText("bold")).toBeNull();
    expect(quote.querySelector("b")).toBeNull();
  });

  it("case 10: the section is a region named Answers", () => {
    render(<ResponseAnswers rows={[row()]} guideId="A4" />);
    expect(screen.getByRole("region", { name: "Answers" })).toBeInTheDocument();
  });
});
