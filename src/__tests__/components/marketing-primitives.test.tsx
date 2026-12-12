// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MarketingPage, MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";

// EBATT-573. Fixture text is placeholder, never page copy.
const COLUMNS = ["", "Column A", "Column B"];
const ROWS = [["Row one", "a1", "b1"], ["Row two", "a2", "b2"]];

/** A page composed as P03 to P06 and P09 will compose theirs. */
const page = () =>
  render(
    <MarketingPage title="Page title" lede="Short-form line.">
      <MarketingSection id="first" heading="First section">
        <MarketingProse>
          <p>Paragraph.</p>
          <h3>Sub-heading</h3>
        </MarketingProse>
      </MarketingSection>
      <MarketingSection id="second" heading="Second section">
        <MarketingTable caption="Fixture table" columns={COLUMNS} rows={ROWS} />
      </MarketingSection>
    </MarketingPage>,
  ).container;

const headingLevels = (root: Element) =>
  Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => Number(h.tagName[1]));

afterEach(cleanup);

describe("MarketingPage", () => {
  it("renders exactly one <h1>, carrying the title, and no <main>", () => {
    const root = page();
    expect(Array.from(root.querySelectorAll("h1"), (h) => h.textContent)).toEqual(["Page title"]);
    expect(root.querySelector("main")).toBeNull();
  });

  it("keeps headings sequential and labels each section by its <h2>", () => {
    const root = page();
    expect(headingLevels(root)).toEqual([1, 2, 3, 2]);
    expect(root.querySelector('section[aria-labelledby="first"] > h2')?.id).toBe("first");
  });
});

describe("MarketingProse and MarketingTable", () => {
  it("gives each column heading scope=col and leaves the corner cell an empty <td>", () => {
    const root = page();
    const head = Array.from(root.querySelectorAll("thead th"), (th) => [th.textContent, th.getAttribute("scope")]);
    expect(head).toEqual([["Column A", "col"], ["Column B", "col"]]);
    expect(root.querySelector("thead td")?.textContent).toBe("");
  });

  it("makes cell 0 of each row a <th scope=row> and the others <td>", () => {
    const rows = Array.from(page().querySelectorAll("tbody tr"), (tr) =>
      Array.from(tr.children, (cell) => `${cell.tagName}:${cell.getAttribute("scope")}`),
    );
    expect(rows).toEqual([["TH:row", "TD:null", "TD:null"], ["TH:row", "TD:null", "TD:null"]]);
  });

  it("renders no header row without columns, and names the table by its caption", () => {
    const { container } = render(<MarketingTable caption="Evidence" rows={ROWS} />);
    expect(container.querySelector("thead")).toBeNull();
    expect(container.querySelector("caption")?.textContent).toBe("Evidence");
    expect(container.querySelectorAll('th[scope="row"]')).toHaveLength(2);
  });

  it("caps the prose measure at 68ch and adds no heading of its own", () => {
    const { container } = render(<MarketingProse><p>Paragraph.</p></MarketingProse>);
    expect(container.firstElementChild?.className).toContain("max-w-[68ch]");
    expect(container.querySelectorAll("h1, h2, h3, h4, h5, h6")).toHaveLength(0);
  });

  it("renders groups as ruled <tbody> elements, a label as one spanning th[scope=rowgroup]", () => {
    const { container } = render(
      <MarketingTable
        caption="Grouped"
        columns={["H1c", "H2c", "H3c"]}
        groups={[{ label: "G", rows: [["r1", "a", "b"]] }, { rows: [["r2", "c", "d"], ["r3", "e", "f"]] }]}
      />,
    );
    const [first, second] = Array.from(container.querySelectorAll("tbody"));
    expect(container.querySelectorAll("tbody")).toHaveLength(2);
    const label = Array.from(first.rows[0].cells, (c) => [c.tagName, c.getAttribute("scope"), c.getAttribute("colspan"), c.textContent]);
    expect(label).toEqual([["TH", "rowgroup", "3", "G"]]);
    expect(second.querySelector('th[scope="rowgroup"]')).toBeNull();
    expect(first.hasAttribute("class")).toBe(false);
    expect(second.classList).toContain("border-t-2");
    const body = Array.from(container.querySelectorAll("tbody tr"), (tr) =>
      Array.from(tr.children, (cell) => `${cell.tagName}:${cell.getAttribute("scope")}:${cell.textContent}`),
    ).slice(1);
    expect(body).toEqual([
      ["TH:row:r1", "TD:null:a", "TD:null:b"],
      ["TH:row:r2", "TD:null:c", "TD:null:d"],
      ["TH:row:r3", "TD:null:e", "TD:null:f"],
    ]);
  });
});

describe("MarketingTable scroll region (#1335)", () => {
  it.each([
    ["Evidence", <MarketingTable key="rows" caption="Evidence" columns={COLUMNS} rows={ROWS} />],
    ["Grouped", <MarketingTable key="groups" caption="Grouped" columns={["H1c", "H2c", "H3c"]} groups={[{ label: "G", rows: [["r1", "a", "b"]] }]} />],
  ])("wraps the %s table in a focusable region named by its caption", (caption, table) => {
    render(table);
    const region = screen.getByRole("region", { name: caption });
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.getAttribute("role")).toBe("region");
    expect(region.getAttribute("aria-label")).toBe(caption);
    expect(region.firstElementChild?.tagName).toBe("TABLE");
    expect(region.className).toContain("overflow-x-auto");
    expect(region.className).toContain("focus-visible:outline-[color:var(--accent-light)]");
  });
});

describe("MarketingTable stackBelow720 (EBATT-919 Sprint 5)", () => {
  const TABLE_CLASS = "mb-6 w-full border-collapse text-left text-[color:var(--foreground-muted)]";

  it("should stack rows into one column below 720 px only when stackBelow720 is set", () => {
    const plain = render(<MarketingTable caption="Plain" columns={COLUMNS} rows={ROWS} />).container;
    const table = plain.querySelector("table");
    expect(table?.className).toBe(TABLE_CLASS);
    expect(table?.querySelector("thead")?.hasAttribute("class")).toBe(false);
    for (const el of plain.querySelectorAll("tbody, tbody tr, tbody th, tbody td")) {
      expect(el.className).not.toContain("max-[720px]:");
    }
    cleanup();

    const container = render(
      <MarketingTable caption="Stacked" columns={COLUMNS} rows={ROWS} stackBelow720 />,
    ).container;
    const stacked = container.querySelector("table");
    expect(stacked?.className).toBe(`${TABLE_CLASS} max-[720px]:block`);
    expect(stacked?.querySelector("thead")?.className).toBe("max-[720px]:hidden");
    expect(stacked?.querySelector("tbody")?.className).toContain("max-[720px]:block");
    expect(stacked?.querySelectorAll("tbody tr")).toHaveLength(2);
    for (const tr of stacked?.querySelectorAll("tbody tr") ?? []) {
      expect(tr.className).toContain("border-b");
      expect(tr.className).toContain("max-[720px]:block");
    }
    for (const cell of stacked?.querySelectorAll("tbody th, tbody td") ?? []) {
      expect(cell.className).toContain("max-[720px]:block");
      expect(cell.className).toContain("max-[720px]:pr-0");
    }
    // Still a table, with its caption, row headings and focusable region.
    expect(stacked?.tagName).toBe("TABLE");
    expect(stacked?.querySelector("caption")?.textContent).toBe("Stacked");
    expect(stacked?.querySelectorAll('th[scope="row"]')).toHaveLength(2);
    expect(container.querySelector('[role="region"]')?.getAttribute("tabindex")).toBe("0");
  });
});

describe("server components (no client boundary)", () => {
  it.each(["MarketingPage.tsx", "MarketingProse.tsx"])("%s has no 'use client' directive", (file) => {
    const source = readFileSync(resolve(process.cwd(), "src/components/marketing", file), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
  });
});
