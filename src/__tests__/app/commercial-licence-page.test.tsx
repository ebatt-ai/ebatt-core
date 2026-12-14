// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));

import CommercialLicencePage, { generateMetadata } from "@/app/commercial-licence/page";

// EBATT-579. Spec §4.4, spelled out here on purpose: importing the strings from the page would
// pin nothing. A copy change is a plan change and edits the page, this test and the probe
// together. Never spell an alternative of the superlative guard's pattern in this file: the guard
// walks src/__tests__/ as well, and SELF is its only exclusion.
// EBATT-881 Sprint 2 updated the `ee/` cells and the hosted third cell from
// docs/prds/EBATT-COMMERCIAL-RULINGS-PRD-2026-12-04.md §5.2 (the EBATT-579 reference stays).
const H1 = "Commercial licence";
const TITLE = "Commercial licence";
const DESCRIPTION = "Who needs a commercial licence for eBatt, what it grants, what it costs, and how to ask.";
const CANONICAL = "https://ebatt.ai/commercial-licence";
const H2S = [
  "Why this document exists", "Who needs a commercial licence", "What the licence grants",
  "What the licence does not grant", "Price list", "What the price does not include",
  "If you stop paying", "How to enquire",
];
/** Every <p> on the page, in document order. The form renders none until it is used. */
const PARAGRAPHS = [
  "eBatt's engineering core is published under an open-source licence, the GNU Affero General Public Licence version 3.0, so that any engineer can read the IEEE 485 implementation, check it against the standard, and disagree with it in public. That is the point: a battery sizing whose method you cannot inspect is a number you have to take on trust, and consulting engineers are not paid to take numbers on trust. The AGPL makes one demand in return, and it is the demand that brings most companies to this page: if you run a modified copy of the software as a service to anyone over a network, you must offer those users your modified source. For an engineering firm doing its own project work that obligation never bites; for a manufacturer embedding eBatt in a product, or a distributor running a branded portal for its dealers, it bites hard.",
  "The commercial licence removes it. You pay an annual fee; your modifications stay yours; the core stays open for everyone else.",
  "You need one if any of these describes what you intend to do.",
  "You do not need one to use ebatt.ai as a customer, to self-host the open core for your own internal engineering work, to modify it for that work, or to contribute improvements back to the project; the AGPL already gives you every one of those, free, and we would rather you took it than paid for something you do not need.",
  "We licence battery catalogue and discharge-curve data separately. The software licence does not cover it, because most of it is not ours to sublicense; it comes from manufacturers under their own terms.",
  "Exclusivity is not on this page, and it is not on this price list. Exclusivity in a defined field of use — DC power-system configurators for a named market, say — is a separate negotiation with its own fee, its own term and its own boundaries, because granting it costs us every other customer in that field. Ask, and we will quote it.",
  "Nor does the licence make eBatt liable for your engineering. The IEEE 485 compliance certificate carries the calculation engine version that produced it, and the adjudication record states which reading of the standard each figure follows, so a reviewer who doubts a number can trace it back to the clause and to the decision taken about that clause. The engineer who signs the design still owns it.",
  "The self-host price is for each instance. An instance is one production copy and one test copy, run for one company, one brand and one country; a second brand or a second country is a second instance at the same price. The price does not move with the number of users, quotes or calculations, and it is fixed for the first three years of your licence. Embedding eBatt in a product you sell, several instances under one agreement and exclusivity in a field are the OEM licence, which we quote.",
  "We quote development work separately, as a fixed-scope project with acceptance gates: building your configurator, importing your catalogue, integrating your quoting workflow. You pay for a phase when it meets the specification, not before.",
  "Three things follow. You keep the code we developed for you and you paid for. Your right to run the ee/ layer, and to keep your changes to the core private, ends with the licence. The open core stays free under the AGPL, so you can go on running it on the AGPL's terms, which means publishing the changes you serve to others.",
  "Tell us, in a paragraph, what you want to run and who will use it. That is enough to price it.",
  "You will get a written answer with a price, a term and the boundaries of the grant. No call is required to get a number.",
  "eBatt™ is a trademark of eBatt Limited. It is not yet registered.",
];
/** Each table, header row first, as TAG/scope:text. A corner cell is an empty <td>. */
const TABLES = [
  { caption: "Who needs a commercial licence", rows: [
    ["TD/:", "TH/col:Situation", "TH/col:Why the AGPL is a problem"],
    ["TH/row:1", "TD/:Run a branded eBatt instance for your customers, distributors or dealers, with changes you do not want to publish", "TD/:AGPL §13 requires you to offer your modified source to those users"],
    ["TH/row:2", "TD/:Embed the eBatt engines inside a product you sell under your own name", "TD/:Distribution under the AGPL carries the source obligation to your buyers"],
    ["TH/row:3", "TD/:Build a closed configurator for your own market — your catalogue, your workflow, your brand", "TD/:Your configuration and code changes would otherwise become public"],
    ["TH/row:4", "TD/:Use the proprietary ee/ layer: quote acceptance today, and commission routing (planned)", "TD/:ee/ is never published under the AGPL and has no open-source licence at all"],
    ["TH/row:5", "TD/:Use the eBatt name or mark on a product or portal", "TD/:The mark is not covered by any open-source licence"],
    ["TH/row:6", "TD/:Need a supported release, a response time and a named contact", "TD/:The open project offers neither"],
  ] },
  { caption: "What the licence grants", rows: [
    ["TD/:", "TH/col:Grant"],
    ["TH/row:Closed modifications", "TD/:Run and modify the eBatt core without the AGPL §13 obligation to publish your changes, for the instances named in your licence"],
    ["TH/row:The ee/ layer", "TD/:Licence to the proprietary features: quote acceptance today, and commission routing (planned)"],
    ["TH/row:Trademark", "TD/:Permission to state \"Powered by eBatt\" on your instance, under the trademark policy published with the repository"],
    ["TH/row:Support", "TD/:Six days of our time in your first two weeks, then a named contact and a stated reply time, with every release and security fix through the term"],
    ["TH/row:Release stream", "TD/:A supported release you can pin to, rather than the public main branch"],
    ["TH/row:Assurance", "TD/:The open core remains published under the AGPL regardless of what happens to your licence, so nothing you build on can be withdrawn from you"],
    ["TH/row:Continuity of the licensor", "TD/:Your licence is with eBatt Limited and its successors and assigns, so it survives any reorganisation of ours without you renegotiating it"],
  ] },
  { caption: "Price list", rows: [
    ["TH/col:Licence", "TH/col:Price", "TH/col:What it covers"],
    ["TH/row:Self-host commercial licence", "TD/:US$33,000 per year for each instance", "TD/:One instance you host, closed modifications, ee/ layer, support, trademark permission"],
    ["TH/row:Hosted white-label", "TD/:By quote", "TD/:One branded site we host and operate for you, your catalogue and branding, support. One flat annual fee for each branded site"],
    ["TH/row:OEM or field-of-use licence", "TD/:By quote", "TD/:Embedding in a product you sell; exclusivity in a defined field; multiple instances; custom development"],
  ] },
  { caption: "What the price does not include", rows: [
    ["TH/col:Not included", "TH/col:How you get it"],
    ["TH/row:Hosting and operating your instance", "TD/:You run it. If you would rather we did, that is the hosted white-label"],
    ["TH/row:Installation and set-up beyond your first two weeks", "TD/:Six days of our time in your first two weeks are included. After that, our time is quoted by the day before work starts"],
    ["TH/row:Custom development", "TD/:A fixed-scope project with acceptance gates, quoted separately"],
    ["TH/row:Battery catalogue and discharge-curve data", "TD/:Licensed separately, under the manufacturers' terms"],
    ["TH/row:Further instances, embedding or exclusivity", "TD/:The OEM or field-of-use licence, by quote"],
    ["TH/row:Battery engineering and reviewed designs", "TD/:Not part of a software licence. The engineer who signs a design owns it"],
  ] },
];
const LABELS = ["Name", "Company", "Email", "What do you want to run, and who will use it?"];
const SUBMIT = "Send Message";

const page = () => render(<CommercialLicencePage />).container;
const cell = (c: Element): string => `${c.tagName}/${c.getAttribute("scope") ?? ""}:${c.textContent}`;

afterEach(cleanup);

describe("/commercial-licence (EBATT-579)", () => {
  it("should have one <h1>, then the eight <h2>s, and nothing deeper", () => {
    const headings = Array.from(page().querySelectorAll("h1, h2, h3, h4, h5, h6"), (h) =>
      `${h.tagName.toLowerCase()}:${h.textContent}`,
    );
    expect(headings).toEqual(["h1:" + H1, ...H2S.map((h) => "h2:" + h)]);
  });

  it("should ship every paragraph byte for byte, in order", () => {
    expect(Array.from(page().querySelectorAll("p"), (p) => p.textContent)).toEqual(PARAGRAPHS);
  });

  it("should ship the four tables with their captions and <th scope> on every heading cell", () => {
    const tables = page().querySelectorAll("table");
    expect(tables).toHaveLength(4);
    tables.forEach((table, i) => {
      expect(table.querySelector("caption")?.textContent).toBe(TABLES[i].caption);
      const rows = Array.from(table.querySelectorAll("tr"), (tr) => Array.from(tr.children, cell));
      expect(rows).toEqual(TABLES[i].rows);
    });
  });

  it("states the true ee/ contents and drops the retired feature names", () => {
    const text = page().textContent ?? "";
    for (const retired of ["billing", "tenancy administration", "lead release", "catalogue promotion"]) {
      expect(text).not.toContain(retired);
    }
    expect(text).toContain("quote acceptance today, and commission routing (planned)");
  });

  it("states the owner's licence terms and drops the retired price wording", () => {
    const text = page().textContent ?? "";
    for (const required of [
      "US$33,000 per year for each instance",
      "Six days of our time in your first two weeks",
      "What the price does not include",
      "If you stop paying",
      "You keep the code we developed for you and you paid for",
    ]) {
      expect(text).toContain(required);
    }
    for (const retired of ["13,000", "From US$"]) {
      expect(text).not.toContain(retired);
    }
    expect(text).not.toMatch(/\bnamed\s+users\b/);
    expect(text).not.toMatch(/\bentry\s+price\b/);
  });

  it("should label its sections in document order", () => {
    const ids = Array.from(page().querySelectorAll("section"), (s) => s.getAttribute("aria-labelledby"));
    expect(ids).toEqual([
      "why", "who-needs", "grants", "not-granted", "price-list", "not-included", "lapse", "enquire",
    ]);
  });

  it("should carry the title, description, canonical URL and matching openGraph fields", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe(TITLE);
    expect(metadata.description).toBe(DESCRIPTION);
    expect(metadata.alternates?.canonical).toBe(CANONICAL);
    // Every arm of Next's OpenGraph union carries title, description and url; the narrow
    // structural cast only reads them as `unknown` for toBe, and is never `any`.
    const og = metadata.openGraph as { title?: unknown; description?: unknown; url?: unknown } | undefined;
    expect(og?.title).toBe(TITLE);
    expect(og?.description).toBe(DESCRIPTION);
    expect(og?.url).toBe(CANONICAL);
  });

  it("should place the one form between the two enquiry paragraphs, with the approved labels and button", () => {
    const root = page();
    const forms = root.querySelectorAll("form");
    expect(forms).toHaveLength(1);
    const form = forms[0];
    const ps = root.querySelectorAll("p");
    // The enquiry paragraphs are 0-based 10 and 11; pin the text first so an off-by-one fails loudly.
    expect(ps[10].textContent).toBe(PARAGRAPHS[10]);
    expect(ps[11].textContent).toBe(PARAGRAPHS[11]);
    expect(ps[10].compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(form.compareDocumentPosition(ps[11]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(Array.from(form.querySelectorAll("label"), (l) => l.textContent)).toEqual(LABELS);
    const buttons = form.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toBe(SUBMIT);
  });

  it("should not say 'is open source', use a registered mark, ship the licensing@ bullet, or use the banned workflow words", () => {
    const text = page().textContent ?? "";
    expect(text).not.toMatch(/\bis open[- ]source\b/i);
    expect(text).not.toContain("®");
    expect(text).not.toContain("licensing@");
    expect(text).not.toMatch(/\b(?:seamless|unified|end-to-end)\b/i);
  });

  it("should be a server component: page.tsx has no 'use client' directive", () => {
    const source = readFileSync(resolve(process.cwd(), "src/app/commercial-licence/page.tsx"), "utf8");
    expect(source).not.toMatch(/^\s*["']use client["']/m);
  });
});
