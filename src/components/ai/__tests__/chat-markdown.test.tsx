// @vitest-environment jsdom
/**
 * EBATT-931 Sprint 1 — the shared chat markdown renderer and its two call sites.
 *
 * The renderer replaces the inline `renderText` both bubbles used to carry, so
 * these cases pin the blocks it adds (headings, pipe tables, lists), the old
 * behaviour it must keep (bold, one span per plain line with a `<br />` between,
 * empty input), and that neither message component stopped calling it.
 *
 * The two bubble mounts mock `ToolResultCard`, `StreamingTextRenderer` and `ai`
 * exactly as `src/__tests__/components/cosmic-chat-message-bubbles.test.tsx`
 * does, so the assertion is about the text render path, not the tool router.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { UIMessage } from "ai";

vi.mock("@/components/ai/ToolResultCard", () => ({
  __esModule: true,
  default: () => null,
  TOOL_DISPLAY_NAMES: {} as Record<string, string>,
}));

vi.mock("@/components/ai/StreamingTextRenderer", () => ({
  __esModule: true,
  default: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

vi.mock("ai", () => ({
  isToolUIPart: () => false,
  getToolName: () => "unknown",
}));

import { ChatMarkdown } from "@/components/ai/chat-markdown";
import CosmicChatMessage from "@/components/ai/CosmicChatMessage";
import LegacyChatMessage from "@/components/ai/LegacyChatMessage";

function renderMarkdown(text: string): HTMLElement {
  return render(<ChatMarkdown text={text} />).container;
}

function makeMessage(role: "user" | "assistant", text: string): UIMessage {
  return {
    id: "test-id",
    role,
    content: text,
    parts: [{ type: "text" as const, text }],
  } as UIMessage;
}

const TABLE_REPLY =
  "## Result\n\n| Check | Value |\n|---|---|\n| Racks | 5 required / 6 installed |\n";

describe("renderChatMarkdown — blocks", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders #, ## and ### as h1, h2 and h3 with their text", () => {
    const one = renderMarkdown("# Title");
    expect(one.querySelector("h1")!.textContent).toBe("Title");
    cleanup();

    const two = renderMarkdown("## Result");
    expect(two.querySelector("h2")!.textContent).toBe("Result");
    cleanup();

    const three = renderMarkdown("### Note");
    expect(three.querySelector("h3")!.textContent).toBe("Note");
  });

  it("does not make a heading of #### Deep or of #hashtag (no space after the hashes)", () => {
    const deep = renderMarkdown("#### Deep");
    expect(deep.querySelector("h1,h2,h3")).toBeNull();
    expect(deep.textContent).toContain("#### Deep");
    cleanup();

    const hash = renderMarkdown("#hashtag");
    expect(hash.querySelector("h1,h2,h3")).toBeNull();
    expect(hash.textContent).toContain("#hashtag");
  });

  it("renders a pipe table with a separator row as table/thead/tbody/th/td", () => {
    const container = renderMarkdown("| Name | Value |\n| --- | --- |\n| Racks | 6 |");
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(container.querySelectorAll("thead")).toHaveLength(1);
    expect(container.querySelectorAll("tbody")).toHaveLength(1);
    const headers = Array.from(container.querySelectorAll("th")).map((el) => el.textContent);
    const body = Array.from(container.querySelectorAll("td")).map((el) => el.textContent);
    expect(headers).toEqual(["Name", "Value"]);
    expect(body).toEqual(["Racks", "6"]);
    expect(container.textContent).toContain("Racks");
    expect(container.textContent).not.toContain("|");
  });

  it("leaves a lone pipe line as text when no separator row follows", () => {
    const container = renderMarkdown("a | b");
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("a | b");
  });

  it("renders consecutive - / * items as one ul and 1. / 2. items as one ol", () => {
    const ul = renderMarkdown("- one\n- two");
    expect(ul.querySelectorAll("ul")).toHaveLength(1);
    expect(ul.querySelectorAll("li")).toHaveLength(2);
    cleanup();

    const star = renderMarkdown("* one\n* two");
    expect(star.querySelectorAll("ul")).toHaveLength(1);
    expect(star.querySelectorAll("li")).toHaveLength(2);
    cleanup();

    const ol = renderMarkdown("1. one\n2. two");
    expect(ol.querySelectorAll("ol")).toHaveLength(1);
    expect(ol.querySelectorAll("li")).toHaveLength(2);
  });

  it("closes a list at the first plain line and renders that line after it", () => {
    const container = renderMarkdown("- one\nplain after");
    expect(container.querySelectorAll("ul")).toHaveLength(1);
    expect(container.querySelector("ul")!.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("ul")!.textContent).not.toContain("plain after");
    expect(container.textContent).toContain("plain after");
  });
});

describe("renderChatMarkdown — inline and plain-line regression", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders **bold** as strong", () => {
    const container = renderMarkdown("**bold**");
    expect(container.querySelector("strong")!.textContent).toBe("bold");
  });

  it("keeps one span per plain line with a br between them", () => {
    const container = renderMarkdown("first\nsecond");
    const spans = container.querySelectorAll("span");
    expect(spans).toHaveLength(2);
    expect(spans[0].textContent).toBe("first");
    expect(spans[1].textContent).toBe("second");
    expect(spans[1].querySelector("br")).not.toBeNull();
  });

  it("renders an empty string as no block element and empty text", () => {
    const container = renderMarkdown("");
    expect(container.querySelector("h1,h2,h3,table,ul,ol")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("escapes raw HTML instead of creating elements", () => {
    const script = renderMarkdown("<script>alert(1)</script>");
    expect(script.querySelector("script")).toBeNull();
    expect(script.textContent).toContain("<script>alert(1)</script>");
    cleanup();

    const img = renderMarkdown("<img src=x onerror=alert(1)>");
    expect(img.querySelector("img")).toBeNull();
    expect(img.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("both chat bubbles render through the shared renderer", () => {
  afterEach(() => {
    cleanup();
  });

  it("CosmicChatMessage renders an h2 and a table for a markdown assistant reply", () => {
    const { container } = render(
      <CosmicChatMessage message={makeMessage("assistant", TABLE_REPLY)} />,
    );
    expect(container.querySelector("h2")!.textContent).toBe("Result");
    expect(container.querySelector("table")!.textContent).toContain("Racks");
  });

  it("LegacyChatMessage renders an h2 and a table for the same reply", () => {
    const { container } = render(
      <LegacyChatMessage message={makeMessage("assistant", TABLE_REPLY)} />,
    );
    expect(container.querySelector("h2")!.textContent).toBe("Result");
    expect(container.querySelector("table")!.textContent).toContain("Racks");
  });
});

/**
 * EBATT-973 (#3345) — the run-3 reply shapes: a GFM delimiter row with one or
 * two hyphens, a numbered list broken by an empty item, and indented markers.
 * F-973-8/F-973-9 are the negative controls that must stay plain text.
 */
describe("EBATT-973 — GFM delimiter rows, empty items and indented markers", () => {
  afterEach(() => {
    cleanup();
  });

  it("should render a short two-column delimiter row (|--|--) as one table", () => {
    const container = renderMarkdown("| Load | Amps |\n|--|--|\n| Trip | 50 |");
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(Array.from(container.querySelectorAll("th")).map((el) => el.textContent)).toEqual(["Load", "Amps"]);
    expect(Array.from(container.querySelectorAll("td")).map((el) => el.textContent)).toEqual(["Trip", "50"]);
    expect(container.textContent).not.toContain("|");
  });

  it("should render the issue's single-column |---| delimiter as one table", () => {
    const container = renderMarkdown("| Capacity |\n|---|\n| 480 Ah |");
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(Array.from(container.querySelectorAll("th")).map((el) => el.textContent)).toEqual(["Capacity"]);
    expect(Array.from(container.querySelectorAll("td")).map((el) => el.textContent)).toEqual(["480 Ah"]);
  });

  it("should render alignment-colon delimiter cells as one table", () => {
    const container = renderMarkdown("| L | R |\n|:--|--:|\n| a | b |");
    expect(container.querySelectorAll("table")).toHaveLength(1);
    expect(Array.from(container.querySelectorAll("th")).map((el) => el.textContent)).toEqual(["L", "R"]);
    expect(Array.from(container.querySelectorAll("td")).map((el) => el.textContent)).toEqual(["a", "b"]);
  });

  it("should keep one ordered list when an item is empty with a trailing space", () => {
    const container = renderMarkdown("1. one\n2. two\n3. \n4. four");
    expect(container.querySelectorAll("ol")).toHaveLength(1);
    const items = Array.from(container.querySelectorAll("li"));
    expect(items.map((el) => el.textContent)).toEqual(["one", "two", "four"]);
    expect(items.map((el) => el.getAttribute("value"))).toEqual(["1", "2", "4"]);
    expect(container.textContent).not.toContain("3.");
  });

  it("should keep one ordered list when an item is an empty bare marker", () => {
    const container = renderMarkdown("1. one\n2. two\n3.\n4. four");
    expect(container.querySelectorAll("ol")).toHaveLength(1);
    const items = Array.from(container.querySelectorAll("li"));
    expect(items.map((el) => el.textContent)).toEqual(["one", "two", "four"]);
    expect(items.map((el) => el.getAttribute("value"))).toEqual(["1", "2", "4"]);
    expect(container.textContent).not.toContain("3.");
  });

  it("should render an indented - list as one ul after its introducing line", () => {
    const container = renderMarkdown("Intro:\n  - one\n  - two");
    expect(container.querySelectorAll("ul")).toHaveLength(1);
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(Array.from(container.querySelectorAll("ul li")).map((el) => el.textContent)).toEqual(["one", "two"]);
    expect(container.textContent).toContain("Intro:");
    expect(container.textContent).not.toContain("- one");
  });

  it("should render an indented numbered list as one ol", () => {
    const container = renderMarkdown("   1. first\n   2. second");
    expect(container.querySelectorAll("ol")).toHaveLength(1);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(Array.from(container.querySelectorAll("ol li")).map((el) => el.textContent)).toEqual(["first", "second"]);
  });

  it("should leave a decimal figure as plain text (control)", () => {
    const container = renderMarkdown("3.5 million");
    expect(container.querySelector("ol,ul")).toBeNull();
    expect(container.textContent).toContain("3.5 million");
  });

  it("should not table-ise a one-cell delimiter under a two-cell header (control)", () => {
    const container = renderMarkdown("| A | B |\n|---|");
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).toContain("|");
  });

  it("should render the run-3 table and indented list in both chat bubbles", () => {
    for (const Bubble of [CosmicChatMessage, LegacyChatMessage] as const) {
      const table = render(
        <Bubble message={makeMessage("assistant", "| Load | Amps |\n|--|--|\n| Trip | 50 |")} />,
      ).container;
      expect(table.querySelectorAll("table")).toHaveLength(1);
      cleanup();

      const list = render(<Bubble message={makeMessage("assistant", "Intro:\n  - one\n  - two")} />).container;
      expect(list.querySelectorAll("ul")).toHaveLength(1);
      cleanup();
    }
  });
});
