/**
 * EBATT-931 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. The assistant chat surface renders the markdown blocks a model
 * reply actually uses. Sprint 1 ships the renderer legs:
 *
 *   RA-931a  GET /ai-assistant against the preview returns 200 with a text/html
 *            body, proving the deployed surface that mounts both chat bubbles is
 *            serving. A non-200, a non-HTML content type or an empty body fails
 *            with the observed status, type and a short body prefix.
 *   RA-931b  the shipped `ChatMarkdown` renders `## Result` plus a pipe table
 *            into `<h2>` and `<table>` with the cell text, and the controls hold:
 *            a plain two-line reply renders no heading and no table, `**bold**`
 *            renders `<strong>`, `- one` / `- two` renders a `<ul>`, and a
 *            `<script>` string creates no `<script` element.
 *
 * Sprint 2 adds legs 931c–931e for the battery summary cards: the search card
 * reads the real tool summary fields and prints a unit only beside a finite
 * number, the detail card unwraps the nested battery row, and the compare card
 * leaves an absent value's cell empty rather than printing a bare unit.
 *
 * EBATT-973 adds the run-3 replay legs:
 *   RA-973a  GFM delimiter rows (`|--|--|`, the single-column `|---|`, alignment
 *            colons) render one `<table>` with their header/body cells, while a
 *            one-cell delimiter under a two-cell header stays plain text.
 *   RA-973b  an empty `3.` / `3. ` item keeps one `<ol>` with the surviving items
 *            and their source `value`s; indented markers render one list, not text;
 *            `3.5 million` stays plain text and `**bold**` still renders `<strong>`.
 *   RA-973c  the shipped `checkReply` -> `replaceOffendingParagraphs` -> renderer
 *            chain on the stored run-3 shape leaves no `|---`, no bare `3.`, no
 *            `8 h`, and one two-item `<ol>`.
 *
 * WHY A REPLAYED RENDER, NOT A LIVE CHAT TURN. POST /api/v1/ai/chat calls the real
 * provider with ANTHROPIC_API_KEY and has no fixture mode (CI binds no key), so a
 * live turn would be billed and nondeterministic. This probe replays the assistant
 * text and renders the exact client component the bubbles mount, anchored on the
 * deployed /ai-assistant page — the pattern recorded for EBATT-929 in
 * scripts/verify-lfp-ai-card.ts:1-37.
 *
 * The probe is a `.ts` file, so rendering uses createElement. It never self-skips.
 * Usage:
 *   BASE_URL=http://localhost:8788 npm run verify -- ai-chat-cards
 * Exit 0 only when both recorded legs PASS; a throw or zero legs exits 1.
 */
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { ChatMarkdown } from "../src/components/ai/chat-markdown";
import { checkReply } from "../src/lib/ai/reply-check/check";
import { replaceOffendingParagraphs } from "../src/lib/ai/reply-check/transform";
import {
  SearchBatteriesCard,
  BatteryDetailCard,
  CompareBatteriesCard,
} from "../src/components/ai/cards/battery-summary-cards";
import type {
  SearchBatteriesOutput,
  BatteryDetail,
  CompareBatteriesOutput,
} from "../src/components/ai/cards/battery-summary-cards";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ASSISTANT_TEXT = "## Result\n\n| Check | Value |\n|---|---|\n| Racks | 5 required / 6 installed |\n";

// EBATT-973 (#3345) run-3 fixtures, reconstructed from issue #3345, PRD S1 and amendment A3.
const F973_1 = "| Load | Amps |\n|--|--|\n| Trip | 50 |";
const F973_2 = "| Capacity |\n|---|\n| 480 Ah |";
const F973_3 = "| L | R |\n|:--|--:|\n| a | b |";
const F973_4 = "1. one\n2. two\n3. \n4. four";
const F973_5 = "1. one\n2. two\n3.\n4. four";
const F973_6 = "Intro:\n  - one\n  - two";
const F973_7 = "   1. first\n   2. second";
const F973_8 = "3.5 million";
const F973_9 = "| A | B |\n|---|";
const F973_10 = "## Where things stand\n\n| | 8 h (before) | 6 h (after) |\n|---|---|---|\n| Cells in series | 54 | 54 |\n\n## To unblock\n\n1. **Upload the revised spec.** If it exists.\n2. **Raise a request.** Asks the owner.\n3. **Go back to 8 h.** Restores the saved profile for 8 h.\n\nI won't give you a battery yet.";

/** Counts whole opening tags (`<ol`, `<li`, `<ul`) in static markup. */
function tagCount(markup: string, tag: string): number {
  return (markup.match(new RegExp(`<${tag}\\b`, "g")) ?? []).length;
}

/** Matches a number at a token boundary, so `3.5` is not a bare `3.`. */
const BARE_ORDERED_MARKER = /(^|\s)3\.(\s|$)/;

/** Renders the shipped renderer to static markup (the probe is `.ts`, so no JSX). */
function renderChat(text: string): string {
  const Renderer = ChatMarkdown as unknown as ComponentType<{ text: string }>;
  return renderToStaticMarkup(createElement(Renderer, { text }));
}

/** Renders a shipped card with a tool-output fixture (the probe is `.ts`, so no JSX). */
function renderCard(Card: ComponentType<{ data: unknown }>, data: unknown): string {
  return renderToStaticMarkup(createElement(Card, { data }));
}

/**
 * Text view of the markup: React 19 inserts `<!-- -->` separators between
 * adjacent text nodes, so strip comments and tags, decode the entities React
 * emits, and collapse whitespace before asserting phrases.
 */
function renderedText(markup: string): string {
  return markup
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const probe = createProbe("EBATT-931 §8.A AI chat cards");

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-931 AI chat cards against ${BASE_URL}`);

  await probe.leg("931a", async (): Promise<LegVerdict> => {
    const res = await probeFetch(
      `${BASE_URL}/ai-assistant`,
      { method: "GET", redirect: "manual" },
      { retries: 0, label: "EBATT-931 GET /ai-assistant" },
    );
    const contentType = res.headers.get("content-type") ?? "";
    const problems: string[] = [];
    if (res.status !== 200) problems.push(`status ${res.status}`);
    if (!contentType.startsWith("text/html")) problems.push(`content-type ${JSON.stringify(contentType)}`);
    if (res.text.trim() === "") problems.push("empty body");
    if (problems.length > 0) {
      return `${problems.join("; ")}; body ${JSON.stringify(res.text.slice(0, 120))}`;
    }
    return null;
  });

  await probe.leg("931b", async (): Promise<LegVerdict> => {
    const markup = renderChat(ASSISTANT_TEXT);
    const text = renderedText(markup);
    const problems: string[] = [];
    if (!markup.includes("<h2")) problems.push("markup has no <h2");
    if (!markup.includes("<table")) problems.push("markup has no <table");
    for (const wanted of ["Result", "Racks", "5 required / 6 installed"]) {
      if (!text.includes(wanted)) problems.push(`text is missing ${JSON.stringify(wanted)}`);
    }

    const plain = renderChat("line one\nline two");
    if (plain.includes("<h2")) problems.push("plain reply rendered an <h2");
    if (plain.includes("<table")) problems.push("plain reply rendered a <table");

    if (!renderChat("**bold**").includes("<strong")) problems.push("bold text rendered no <strong");
    if (!renderChat("- one\n- two").includes("<ul")) problems.push("dash list rendered no <ul");
    if (renderChat("<script>alert(1)</script>").includes("<script")) {
      problems.push("script string rendered a <script element");
    }

    if (problems.length > 0) return `${problems.join("; ")}; text ${JSON.stringify(text.slice(0, 200))}`;
    return null;
  });

  await probe.leg("931c", async (): Promise<LegVerdict> => {
    const full: SearchBatteriesOutput = {
      batteries: [
        {
          id: 7,
          model_name: "RA-FICTIONAL-100",
          manufacturer: "Fictional Cell Co",
          chemistry: "VRLA",
          nominal_voltage: 12,
          nominal_capacity_ah: 100,
        },
      ],
      total: 1,
    };
    const text = renderedText(renderCard(SearchBatteriesCard as unknown as ComponentType<{ data: unknown }>, full));
    const problems: string[] = [];
    for (const wanted of ["RA-FICTIONAL-100", "12V", "100Ah"]) {
      if (!text.includes(wanted)) problems.push(`text is missing ${JSON.stringify(wanted)}`);
    }
    const withoutCapacity = renderedText(
      renderCard(SearchBatteriesCard as unknown as ComponentType<{ data: unknown }>, {
        batteries: [{ model_name: "RA-FICTIONAL-100", nominal_voltage: 12 }],
        total: 1,
      } satisfies SearchBatteriesOutput),
    );
    if (withoutCapacity.includes("Ah")) problems.push("omitted capacity still printed Ah");
    if (problems.length > 0) return `${problems.join("; ")}; text ${JSON.stringify(text.slice(0, 200))}`;
    return null;
  });

  await probe.leg("931d", async (): Promise<LegVerdict> => {
    const base = {
      model_name: "RA-FICTIONAL-100",
      manufacturer: "Fictional Cell Co",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
      design_life_years: 10,
      dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
    };
    const nullWeight: BatteryDetail = { battery: { ...base, weight_kg: null }, discharge_rates: {} };
    const text = renderedText(renderCard(BatteryDetailCard as unknown as ComponentType<{ data: unknown }>, nullWeight));
    const problems: string[] = [];
    if (!text.includes("RA-FICTIONAL-100")) problems.push("text is missing the model name");
    for (const forbidden of ["kg", "undefined", "null"]) {
      if (text.includes(forbidden)) problems.push(`null weight rendered ${JSON.stringify(forbidden)}`);
    }
    const withWeight: BatteryDetail = { battery: { ...base, weight_kg: 45 }, discharge_rates: {} };
    const positive = renderedText(renderCard(BatteryDetailCard as unknown as ComponentType<{ data: unknown }>, withWeight));
    if (!positive.includes("45kg")) problems.push("positive control did not render 45kg");
    if (problems.length > 0) return `${problems.join("; ")}; text ${JSON.stringify(text.slice(0, 200))}`;
    return null;
  });

  await probe.leg("931e", async (): Promise<LegVerdict> => {
    const compare: CompareBatteriesOutput = {
      batteries: [
        {
          battery: {
            model_name: "RA-FICTIONAL-101",
            chemistry: "VRLA",
            nominal_voltage: 12,
            nominal_capacity_ah: 100,
            weight_kg: 45,
          },
          discharge_rates: {},
        },
        {
          battery: {
            model_name: "RA-FICTIONAL-102",
            chemistry: "VRLA",
            nominal_voltage: 12,
            nominal_capacity_ah: 100,
            weight_kg: null,
          },
          discharge_rates: {},
        },
      ],
    };
    const text = renderedText(renderCard(CompareBatteriesCard as unknown as ComponentType<{ data: unknown }>, compare));
    const problems: string[] = [];
    for (const wanted of ["RA-FICTIONAL-101", "RA-FICTIONAL-102"]) {
      if (!text.includes(wanted)) problems.push(`text is missing ${JSON.stringify(wanted)}`);
    }
    const kgCount = text.split("kg").length - 1;
    if (kgCount !== 1) problems.push(`expected kg once, observed ${kgCount}`);
    for (const forbidden of ["undefined", "null"]) {
      if (text.includes(forbidden)) problems.push(`text rendered ${JSON.stringify(forbidden)}`);
    }
    if (problems.length > 0) return `${problems.join("; ")}; text ${JSON.stringify(text.slice(0, 200))}`;
    return null;
  });

  await probe.leg("973a", async (): Promise<LegVerdict> => {
    const problems: string[] = [];
    const tables: Array<{ fixture: string; headers: string[]; cells: string[] }> = [
      { fixture: F973_1, headers: ["Load", "Amps"], cells: ["Trip", "50"] },
      { fixture: F973_2, headers: ["Capacity"], cells: ["480 Ah"] },
      { fixture: F973_3, headers: ["L", "R"], cells: ["a", "b"] },
    ];
    for (const { fixture, headers, cells } of tables) {
      const markup = renderChat(fixture);
      const text = renderedText(markup);
      if (!markup.includes("<table")) problems.push(`no <table for ${JSON.stringify(fixture)}`);
      for (const wanted of [...headers, ...cells]) {
        if (!text.includes(wanted)) problems.push(`table text is missing ${JSON.stringify(wanted)}`);
      }
      for (const literal of ["|--|", "|---", "|:--|"]) {
        if (text.includes(literal)) problems.push(`text still shows ${JSON.stringify(literal)}`);
      }
    }
    // Control: a one-cell delimiter under a two-cell header must stay plain text.
    const control = renderChat(F973_9);
    if (control.includes("<table")) problems.push("one-cell delimiter under a two-cell header became a table");
    if (!renderedText(control).includes("|")) problems.push("control lost its pipes");
    if (problems.length > 0) return problems.join("; ");
    return null;
  });

  await probe.leg("973b", async (): Promise<LegVerdict> => {
    const problems: string[] = [];
    for (const fixture of [F973_4, F973_5]) {
      const markup = renderChat(fixture);
      const text = renderedText(markup);
      const olCount = tagCount(markup, "ol");
      if (olCount !== 1) problems.push(`expected one <ol> for ${JSON.stringify(fixture)}, observed ${olCount}`);
      if (tagCount(markup, "li") !== 3) problems.push(`expected three <li> for ${JSON.stringify(fixture)}`);
      for (const value of [1, 2, 4]) {
        if (!markup.includes(`value="${value}"`)) problems.push(`missing value="${value}"`);
      }
      if (text.includes("3. ")) problems.push('text still shows "3. "');
      if (BARE_ORDERED_MARKER.test(text)) problems.push("text still shows a bare 3.");
    }
    const ul = renderChat(F973_6);
    if (tagCount(ul, "ul") !== 1) problems.push(`indented dash list rendered ${tagCount(ul, "ul")} <ul>`);
    if (tagCount(ul, "li") !== 2) problems.push(`indented dash list rendered ${tagCount(ul, "li")} <li>`);
    if (renderedText(ul).includes("- one")) problems.push("text still shows - one");
    const indentedOl = renderChat(F973_7);
    if (tagCount(indentedOl, "ol") !== 1) problems.push(`indented numbered list rendered ${tagCount(indentedOl, "ol")} <ol>`);
    if (tagCount(indentedOl, "li") !== 2) problems.push(`indented numbered list rendered ${tagCount(indentedOl, "li")} <li>`);
    // Controls: a decimal figure is not a list; bold still renders.
    if (renderChat(F973_8).includes("<ol")) problems.push("3.5 million rendered an <ol");
    if (!renderChat("**bold**").includes("<strong")) problems.push("bold text rendered no <strong");
    if (problems.length > 0) return problems.join("; ");
    return null;
  });

  await probe.leg("973c", async (): Promise<LegVerdict> => {
    const problems: string[] = [];
    const result = checkReply({
      text: F973_10,
      toolResults: [{ toolName: "calculateIEEE485", input: {}, output: { backupTimeMinutes: 360 } }],
    });
    if (result.violations.length === 0) problems.push("checkReply flagged nothing on the run-3 shape");
    const markup = renderChat(replaceOffendingParagraphs(F973_10, result.violations));
    const text = renderedText(markup);
    if (text.includes("|---")) problems.push("repaired text still shows |---");
    if (text.includes("8 h")) problems.push("repaired text still shows 8 h");
    if (BARE_ORDERED_MARKER.test(text)) problems.push("repaired text still shows a bare 3.");
    const olCount = tagCount(markup, "ol");
    if (olCount !== 1) problems.push(`expected one <ol>, observed ${olCount}`);
    if (tagCount(markup, "li") !== 2) problems.push("expected two <li>");
    if (problems.length > 0) return problems.join("; ");
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-931 probe crashed: ${errorText(err)}`);
  probe.finish();
});
