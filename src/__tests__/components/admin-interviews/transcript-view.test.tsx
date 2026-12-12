// @vitest-environment jsdom
/**
 * EBATT-732 Sprint 2, SPEC §5 cases 9-13: the console's read-only AI conversation.
 *
 * Every fixture is a full `InterviewMessageFlow` (all eight stored fields plus the two 0113 flow
 * columns, fixed timestamps). The suite pins the claim ↔ effect wording too: a model tool call reads
 * "asked to record", never "recorded", because the view cannot know whether the row was stored.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import TranscriptView from "@/components/admin-interviews/TranscriptView";
import type { InterviewMessageFlow } from "@/lib/interviews/ai/transcript-store";

function message(overrides: Partial<InterviewMessageFlow> = {}): InterviewMessageFlow {
  return {
    id: "msg-1",
    responseId: "resp-1",
    seq: 1,
    role: "respondent",
    content: "Hello",
    modelId: null,
    toolCalls: null,
    createdAt: "2026-11-10T09:00:00Z",
    questionId: null,
    kind: null,
    ...overrides,
  };
}

/** The A4.03 record request as `turn.ts` stores it. */
const A403_CALL = {
  toolName: "recordAnswer",
  input: { questionId: "A4.03", disposition: "answered", messageSeqs: [1, 3] },
};

afterEach(cleanup);

describe("EBATT-732 Sprint 2 — TranscriptView", () => {
  it("case 9: an empty transcript renders the heading and the empty line", () => {
    render(<TranscriptView transcript={[]} />);
    const region = screen.getByRole("region", { name: "AI conversation" });
    expect(within(region).getByText("No AI conversation for this response.")).toBeInTheDocument();
    expect(within(region).queryByRole("list")).toBeNull();
  });

  it("case 10: a respondent row is numbered, labelled and quoted word for word", () => {
    const content = "Zeile eins\nÜbersicht – 48 V";
    const { container } = render(<TranscriptView transcript={[message({ content })]} />);

    expect(screen.getByText("#1 Respondent, their own words")).toBeInTheDocument();
    const quote = container.querySelector("blockquote");
    expect(quote).not.toBeNull();
    expect(quote?.textContent).toBe(content);
  });

  it("case 11: an interviewer row is labelled as model text and never quoted", () => {
    const { container } = render(
      <TranscriptView transcript={[message({ role: "interviewer", content: "Which site?" })]} />,
    );

    expect(screen.getByText("#1 AI interviewer, model text (not the respondent's words)"))
      .toBeInTheDocument();
    expect(screen.getByText("Which site?")).toBeInTheDocument();
    expect(container.querySelectorAll("blockquote")).toHaveLength(0);
  });

  it("case 11: an empty interviewer row reads (no text)", () => {
    render(<TranscriptView transcript={[message({ role: "interviewer", content: "" })]} />);
    expect(screen.getByText("(no text)")).toBeInTheDocument();
  });

  it("case 12: a recordAnswer call renders as a request naming its question and sequences", () => {
    render(<TranscriptView transcript={[message({ toolCalls: [A403_CALL] })]} />);
    expect(screen.getByText(
      "The model asked to record A4.03 (answered) from #1, #3. Whether it was stored is shown under Answers.",
    )).toBeInTheDocument();
  });

  it("case 12: a call with no sequences renders without the from clause (S2-D2)", () => {
    render(<TranscriptView transcript={[message({
      toolCalls: [{ ...A403_CALL, input: { ...A403_CALL.input, messageSeqs: [] } }],
    })]} />);
    expect(screen.getByText(
      "The model asked to record A4.03 (answered). Whether it was stored is shown under Answers.",
    )).toBeInTheDocument();
  });

  it("case 12: malformed tool calls render nothing and do not throw", () => {
    const malformed = [
      null,
      "x",
      {},
      { toolName: "other", input: A403_CALL.input },
      { toolName: "recordAnswer", input: { ...A403_CALL.input, messageSeqs: ["1"] } },
      { toolName: "recordAnswer" },
      { toolName: "recordAnswer", input: { disposition: "answered", messageSeqs: [1] } },
    ];
    render(<TranscriptView transcript={[message({ toolCalls: malformed })]} />);

    expect(screen.getByText("#1 Respondent, their own words")).toBeInTheDocument();
    expect(screen.queryByText(/The model asked to record/)).toBeNull();
  });

  it("case 12: toolCalls null renders no request line", () => {
    render(<TranscriptView transcript={[message({ toolCalls: null })]} />);
    expect(screen.queryByText(/The model asked to record/)).toBeNull();
  });

  it("case 13: rows render in seq order and the prop array is not mutated", () => {
    const given = [
      message({ id: "m3", seq: 3, content: "third" }),
      message({ id: "m1", seq: 1, content: "first" }),
      message({ id: "m2", seq: 2, content: "second" }),
    ];
    const { container } = render(<TranscriptView transcript={given} />);

    const labels = [...container.querySelectorAll("li > p:first-child")].map((p) => p.textContent);
    expect(labels.map((label) => label?.split(" ")[0])).toEqual(["#1", "#2", "#3"]);
    expect(given.map((row) => row.seq)).toEqual([3, 1, 2]);
  });

  it("case 12: the request line never claims the answer was recorded", () => {
    const { container } = render(<TranscriptView transcript={[message({ toolCalls: [A403_CALL] })]} />);
    const requestLine = [...container.querySelectorAll("p")]
      .find((p) => p.textContent?.startsWith("The model asked to record"));
    expect(requestLine?.textContent).toBeDefined();
    expect(requestLine?.textContent).not.toMatch(/recorded/);
  });
});

describe("EBATT-868 Sprint 2 — flow line, truthful label and transcript downloads", () => {
  it("prints an interviewer ask row's question and kind", () => {
    render(<TranscriptView transcript={[message({
      role: "interviewer", content: "Which site?", questionId: "A4.03", kind: "ask",
    })]} />);

    expect(screen.getByText("question A4.03 · kind: ask")).toBeInTheDocument();
    expect(screen.getByText("#1 AI interviewer, scripted text (not the respondent's words)"))
      .toBeInTheDocument();
  });

  it("prints a respondent answer row's own question and kind", () => {
    render(<TranscriptView transcript={[message({
      content: "Synthetic answer", questionId: "A4.04", kind: "answer",
    })]} />);

    expect(screen.getByText("question A4.04 · kind: answer")).toBeInTheDocument();
    expect(screen.getByText("#1 Respondent, their own words")).toBeInTheDocument();
  });

  it("prints neither flow value for a pre-0113 row and keeps the recordAnswer line", () => {
    render(<TranscriptView transcript={[message({
      questionId: null, kind: null, toolCalls: [A403_CALL],
    })]} />);

    expect(screen.queryByText(/^question /)).toBeNull();
    expect(screen.queryByText(/kind:/)).toBeNull();
    expect(screen.getByText(
      "The model asked to record A4.03 (answered) from #1, #3. Whether it was stored is shown under Answers.",
    )).toBeInTheDocument();
  });

  it("A3: an interviewer row with a stored kind says scripted text; a null kind keeps model text", () => {
    const { rerender } = render(<TranscriptView transcript={[message({
      role: "interviewer", kind: "ask", questionId: "A4.03",
    })]} />);
    expect(screen.getByText("#1 AI interviewer, scripted text (not the respondent's words)"))
      .toBeInTheDocument();

    rerender(<TranscriptView transcript={[message({ role: "interviewer", kind: null })]} />);
    expect(screen.getByText("#1 AI interviewer, model text (not the respondent's words)"))
      .toBeInTheDocument();
  });

  it("A4: an unknown stored kind prints the stored value, never undefined", () => {
    render(<TranscriptView transcript={[message({
      questionId: "A4.03", kind: "mystery" as InterviewMessageFlow["kind"],
    })]} />);

    expect(screen.getByText("question A4.03 · kind: mystery")).toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).toBeNull();
  });

  it("links to both exports with the response id encoded, under the super_admin note", () => {
    render(<TranscriptView transcript={[message({ responseId: "resp/1" })]} />);

    const csv = screen.getByText("Download transcript: CSV");
    const json = screen.getByText("Download transcript: JSON");
    expect(csv.getAttribute("href")).toBe(
      "/api/v1/admin/interviews/responses/resp%2F1?format=csv",
    );
    expect(json.getAttribute("href")).toBe(
      "/api/v1/admin/interviews/responses/resp%2F1?format=json",
    );
    expect(screen.getByText("Downloads need the super_admin role.")).toBeInTheDocument();
  });

  it("an empty transcript renders neither the links nor the role note", () => {
    render(<TranscriptView transcript={[]} />);

    expect(screen.queryByText("Download transcript: CSV")).toBeNull();
    expect(screen.queryByText("Download transcript: JSON")).toBeNull();
    expect(screen.queryByText("Downloads need the super_admin role.")).toBeNull();
  });
});
