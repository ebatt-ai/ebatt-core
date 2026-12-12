// @vitest-environment jsdom
/**
 * EBATT-732 Sprint 2, SPEC §5 cases 10-12: the respondent chat bubble.
 *
 * The shared streaming renderer is stubbed and its props are recorded, so the suite can prove the
 * bubble passes the turn's text and streaming flag through and renders the finished paragraph via
 * its own `renderFinal`. Case 12 reads the component's imports: one assistant component, nothing
 * from the server-side AI directory.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";

const stream = vi.hoisted(() => ({
  props: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/components/ai/StreamingTextRenderer", async () => {
  const React = await import("react");
  return {
    default: function StreamingTextRendererStub(props: Record<string, unknown>) {
      stream.props.push(props);
      return React.createElement("span", { "data-testid": "streaming" }, String(props.text));
    },
  };
});

import InterviewChatMessage from "@/components/interview/InterviewChatMessage";
import type { InterviewChatTurn } from "@/lib/interviews/interview-chat-request";

function turn(overrides: Partial<InterviewChatTurn> = {}): InterviewChatTurn {
  return { id: 1, role: "respondent", text: "Hello", streaming: false, ...overrides };
}

beforeEach(() => {
  stream.props.length = 0;
});

afterEach(cleanup);

describe("EBATT-732 Sprint 2 — InterviewChatMessage", () => {
  it("case 10: a respondent turn renders You and its text word for word", () => {
    const text = "Zeile eins\nZeile zwei – 48 V";
    const { container } = render(<InterviewChatMessage turn={turn({ text })} />);

    expect(screen.getByText("You")).toBeInTheDocument();
    const paragraphs = [...container.querySelectorAll("p")];
    expect(paragraphs.map((p) => p.textContent)).toContain(text);
    expect(stream.props).toHaveLength(0);
  });

  it("case 11: a streaming interviewer turn passes text and flag to the renderer", () => {
    render(<InterviewChatMessage turn={turn({ role: "interviewer", text: "Hel", streaming: true })} />);

    expect(screen.getByText("AI interviewer")).toBeInTheDocument();
    expect(stream.props.at(-1)?.text).toBe("Hel");
    expect(stream.props.at(-1)?.isStreaming).toBe(true);
  });

  it("case 11: renderFinal returns the finished text as a paragraph", () => {
    render(<InterviewChatMessage turn={turn({ role: "interviewer", text: "Hel", streaming: true })} />);
    const renderFinal = stream.props.at(-1)?.renderFinal as (text: string) => React.ReactNode;
    render(<>{renderFinal("Done.")}</>);

    const paragraph = screen.getByText("Done.");
    expect(paragraph.tagName).toBe("P");
  });

  it("case 11: an empty, finished interviewer turn renders nothing", () => {
    const { container } = render(
      <InterviewChatMessage turn={turn({ role: "interviewer", text: "", streaming: false })} />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(stream.props).toHaveLength(0);
  });

  it("case 11: an empty interviewer turn that is still streaming renders the label and the renderer", () => {
    render(<InterviewChatMessage turn={turn({ role: "interviewer", text: "", streaming: true })} />);
    expect(screen.getByText("AI interviewer")).toBeInTheDocument();
    expect(screen.getByTestId("streaming")).toBeInTheDocument();
  });

  it("case 12: the bubble imports exactly one assistant component and nothing from the AI library", () => {
    const source = readFileSync("src/components/interview/InterviewChatMessage.tsx", "utf-8");
    const specifiers = [...source.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((match) => match[1]);

    expect(specifiers.filter((specifier) => specifier.startsWith("@/components/ai/")))
      .toEqual(["@/components/ai/StreamingTextRenderer"]);
    expect(specifiers.filter((specifier) => specifier.startsWith("@/lib/ai/"))).toEqual([]);
  });
});
