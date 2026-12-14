// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import TrustPage, { generateMetadata } from "@/app/trust/page";
import { ADR_RECORD_COUNT, DC_SYSTEM_COUNT, ENGINE_LINES_OVER } from "@/lib/marketing/generated-adr-content";

// EBATT-578 Sprint 6. Spec §4.8 copy, spelled out here on purpose: importing it from the page
// would pin nothing. The derived figures come from the generated module and are never typed in
// this file (case 7 checks that mechanically). The pinned CI figures are facts, not derived (D12).
// EBATT-590: corrections §5c's heading and three paragraphs, in page order (after the adjudication record).
const fmt = (n: number): string => n.toLocaleString("en-US");

const LEDE = "Every figure traces to a clause, and every contested reading is written down.";
const PARAGRAPHS = [
  "IEEE Std 485-2020 is not a formula; it is a procedure with judgement in it. Sizing a battery to it means choosing a reading of §6 — which section of the duty cycle governs, which capacity rating factor applies at which duration, what to do when a duty falls outside the manufacturer's measured range — and a calculator that hides those choices is not simpler, only quieter.",
  "eBatt makes each one explicit. Nothing is hidden. The duty-cycle worksheet prints every period, its current change, its time to the end of the governing section, its capacity rating factor and its section term, and it marks the section the battery was sized on. The compliance notes name the clause behind each step. Where the standard is genuinely ambiguous, we record the reading as an architecture decision record, with its reasoning, and publish it.",
  "Six of those records settle the IEEE 485 questions specifically, ADR-015 to ADR-020: the section-walk method, the capacity rating factor and its long-end clamp, the temperature and voltage window, out-of-range depth of discharge, and end-of-discharge and equalise voltages. A seventh, ADR-028, came later — written on 21 September 2026 after a walkthrough found the symbol Kt attached to two different quantities on one screen. It rules which of them may carry the symbol, records the three alternatives it rejected and the reason for each, and names the mismatch the fix left behind rather than tidying it out of sight.",
  "That last clause is the point of the whole page. An adjudication record listing only the decisions that went well would be marketing.",
  "A requirement confirmed through the requirements path carries its own provenance: the field, the value, where the value came from and the moment it landed. Write the same field later through another path and the entry is dropped, rather than kept as a stale claim. That field then carries no provenance at all, and we would rather leave the gap than keep the lie. Provenance also covers only the requirement inputs an engineer confirms, not the figures a calculation derives from them, so the honest summary is narrower than it first sounds: you can establish where an input came from, and you trace a computed number through its clause and its adjudication record instead.",
  "Stage status works the same way round. The application derives each stage's status on every read from evidence it can point at — a requirements record, a specification document, an IEEE 485 result, a selected battery, a saved layout with its drawings, a request for quotation that somebody actually sent, and a package that reached completion rather than one somebody remembered ticking off on a Friday afternoon — and it never consults the stored status map that earlier versions kept. But the evidence test asks whether a result is present, not whether it is a result. An owner patching their own project can put an empty object where a calculation belongs. The stage counts it. So a project can be made to look further along than its artefacts justify, and that is a limit of an owner-scoped API rather than a claim anyone should read as a guarantee.",
  "The third one is the sentence engineers actually ask for, and it holds without qualification. If the assistant proposes a value that differs from one the engineer has already held in the project, the sizing tool does not quietly take the better guess and compute. It stops, says which value it wanted to change and what it wanted to change it to, waits for an answer, and then replaces only the keys the engineer agreed to in that conversation. It treats a difference of capitalisation as no difference at all. A model that can silently overwrite a held input is a model you have to check line by line, which is the opposite of useful.",
  "The capacity rating factor for VRLA comes from measured manufacturer discharge data in the eBatt catalogue, or from a selected product's own datasheet where its measured range covers the duty. For vented lead-acid it comes from one manufacturer's measured OPzS data. For nickel-cadmium it comes from a generic table nobody has validated against manufacturer data. Lithium is not sized by a rating factor at all: it has its own method, with every default named on the report. Nickel-cadmium and lithium sit outside IEEE 485 altogether. That is a limit, not a defect. The calculator displays the Peukert number because engineers expect to see it, then says on the screen, not in a footnote, that it does not apply it.",
  // #1880 (EBATT-698): no fixed data vintage — each configurator result names its own.
  `The battery catalogue covers few ranges today. The DC system configurator searches an operator catalogue seeded with ${fmt(DC_SYSTEM_COUNT)} systems from a vendor dataset, plus the systems other publishers list. Prices are indicative, which the configurator says above its own results, and each result names its own data vintage and review status. None of that is a reason to distrust the arithmetic. All of it is a reason to have a result independently verified before it goes into a procurement. What is built, switched off and not built is listed under Features.`,
];
const TESTS_CELL =
  "14,108 passing, 0 failing, 11 skipped, across 1,111 files — the unit-tests run on branch iwo/EBATT-BUGFIX-1289, 3 October 2026";
const ROWS = [
  // #1856: /trust publishes the engine size rounded down to the thousand, never the exact count.
  ["TH/row:Engine", `TD/:over ${fmt(ENGINE_LINES_OVER)} lines, server-side only, never sent to the browser`],
  ["TH/row:Tests", `TD/:${TESTS_CELL}`],
  ["TH/row:Adjudication records", `TD/:${ADR_RECORD_COUNT}, published at /methodology/adr`],
  ["TH/row:Stamped on the IEEE 485 compliance certificate", "TD/:Calculation engine version"],
  ["TH/row:Standards implemented", "TD/:IEEE Std 485-2020 · EN 50272-2"],
];
const FORBIDDEN = ["Twenty-nine", "on main", "Stamped on every output", "catalogue data revision", "2,477", "12,482", "is open source", "®", "2019–2020", "vendor dataset at indicative prices"];

const page = (): HTMLElement => render(<TrustPage />).container;
const source = (path: string): string => readFileSync(resolve(process.cwd(), path), "utf8");

/** Returns the derived figures typed out in `text`, built from the constants so this file never spells them. */
function typedFigures(text: string): string[] {
  const literals = [ENGINE_LINES_OVER, DC_SYSTEM_COUNT].flatMap((n) => [String(n), fmt(n)]); // #1856: the rounded figure either way
  const found = literals.filter((l) => text.includes(l));
  return new RegExp(`\\b${ADR_RECORD_COUNT}\\b`).test(text) ? [...found, String(ADR_RECORD_COUNT)] : found;
}

afterEach(cleanup);

describe("/trust (EBATT-578)", () => {
  it("has one <h1> and the four section <h2>s, and nothing deeper", () => {
    const headings = Array.from(page().querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) => `${h.tagName}:${h.textContent}`);
    expect(headings).toEqual([
      "H1:Why you can check this",
      "H2:The method",
      "H2:The adjudication record",
      "H2:The project record",
      "H2:What it does not do",
    ]);
  });

  it("ships the lede and the nine paragraphs byte for byte, the DC count derived", () => {
    expect(Array.from(page().querySelectorAll("p"), (p) => p.textContent)).toEqual([LEDE, ...PARAGRAPHS]);
  });

  it("ships the evidence table with no thead and a <th scope=row> on every row", () => {
    const root = page();
    expect(root.querySelector("table thead")).toBeNull();
    const rows = Array.from(root.querySelectorAll("table tr"), (tr) =>
      Array.from(tr.children, (c) => `${c.tagName}/${c.getAttribute("scope") ?? ""}:${c.textContent}`),
    );
    expect(rows).toEqual(ROWS);
    expect(root.querySelector("table caption")?.textContent).toBe("Evidence table");
  });

  it("marks the Tests cell with its pinned CI run", () => {
    const marked = page().querySelectorAll("[data-ci-run]");
    expect(marked).toHaveLength(1);
    expect(marked[0].getAttribute("data-ci-run")).toBe("37094348909");
    expect(marked[0].textContent).toBe(TESTS_CELL);
  });

  it("links Features, the record index, methodology and open source, and nothing else", () => {
    const links = Array.from(page().querySelectorAll("a"), (a) => [a.getAttribute("href"), a.textContent]);
    expect(links).toEqual([
      ["/features#not-built", "Features"],
      ["/methodology/adr", "Adjudication records"],
      ["/methodology", "Methodology"],
      ["/open-source", "Open source"],
    ]);
  });

  it.each(FORBIDDEN)("does not render the retired or forbidden copy %j", (term) => {
    expect(page().textContent ?? "").not.toContain(term);
  });

  it("never types a derived figure, in the page or in this test", () => {
    expect(typedFigures(source("src/app/trust/page.tsx"))).toEqual([]);
    expect(typedFigures(source("src/__tests__/app/trust-page.test.tsx"))).toEqual([]);
  });

  it("carries the page's title, meta description and canonical URL", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("Trust the numbers");
    expect(metadata.description).toBe(
      "How eBatt's IEEE 485 implementation is built, checked and recorded — including what it does not do.",
    );
    expect(metadata.alternates?.canonical).toBe("https://ebatt.ai/trust");
  });
});
