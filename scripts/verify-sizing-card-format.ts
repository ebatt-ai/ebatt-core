/**
 * EBATT-974 §8.A runtime acceptance, browser-free and model-free.
 *
 * WHAT IT PROVES. The assistant's IEEE 485 sizing card formats every current it
 * prints to at most one decimal place and hides a step description that only
 * restates that step's own minute window (#3346):
 *
 *   RA-974a  GET /ai-assistant against the preview returns 200 with a text/html
 *            body, proving the deployed surface that mounts the sizing card is
 *            serving. A non-200, a non-HTML content type or an empty body fails
 *            with the observed status, type and a short body prefix.
 *   RA-974b  the shipped `CalculationCard` replays a tool-result-shaped fixture
 *            with a raw `avgCurrentA`/`currentA` and an extracted period step:
 *            it renders `average 23.5 A` and `0–1 min 23.5 A`, prints `0–1 min`
 *            exactly once, hides `0-1min`, keeps the distinct `Total continuous
 *            load` description, and never emits the raw float.
 *   RA-974c  a scalar fixture with raw and integer event currents renders
 *            `76.7 A` and `200 A` (no `200.0 A`), and a `0-1min` description on
 *            a 479–480 step stays visible (a different window is information).
 *
 * WHY A REPLAYED RENDER, NOT A LIVE CHAT TURN. POST /api/v1/ai/chat calls the real
 * provider with ANTHROPIC_API_KEY and has no fixture mode, so a live turn would be
 * billed and nondeterministic. This probe renders the exact client component the
 * tool card mounts, anchored on the deployed /ai-assistant page — the pattern
 * recorded for EBATT-931 in scripts/verify-ai-chat-cards.ts:1-37.
 *
 * The probe is a `.ts` file, so rendering uses createElement. It never self-skips.
 * Usage:
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-sizing-card-format.ts
 * Exit 0 only when all three recorded legs PASS; a throw or zero legs exits 1.
 */
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { CalculationCard, type CalcResult } from "../src/components/ai/cards/calculation-cards";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");

/** Renders the shipped card with a tool-result fixture (the probe is `.ts`, so no JSX). */
function renderCard(data: CalcResult): string {
  const Card = CalculationCard as unknown as ComponentType<{ data: unknown }>;
  return renderToStaticMarkup(createElement(Card, { data }));
}

/**
 * Text view of the markup: React 19 inserts `<!-- -->` separators between
 * adjacent text nodes, so strip comments and tags, decode the entities React
 * emits, and collapse whitespace before asserting phrases (operator amendment A2).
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

const probe = createProbe("EBATT-974 §8.A sizing card format");

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-974 sizing card format against ${BASE_URL}`);

  await probe.leg("974a", async (): Promise<LegVerdict> => {
    const res = await probeFetch(
      `${BASE_URL}/ai-assistant`,
      { method: "GET", redirect: "manual" },
      { retries: 0, label: "EBATT-974 GET /ai-assistant" },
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

  await probe.leg("974b", async (): Promise<LegVerdict> => {
    const fixture: CalcResult = {
      requiredCapacityAh: 176,
      avgCurrentA: 23.462499999999995,
      dutyCycle: [
        { description: "0-1min", startTime: 0, endTime: 1, currentA: 23.462499999999995 },
        { description: "Total continuous load", startTime: 1, endTime: 479, currentA: 23.2 },
      ],
    };
    const text = renderedText(renderCard(fixture));
    const problems: string[] = [];
    for (const wanted of ["average 23.5 A", "0–1 min 23.5 A", "Total continuous load"]) {
      if (!text.includes(wanted)) problems.push(`text is missing ${JSON.stringify(wanted)}`);
    }
    const windowCount = text.split("0–1 min").length - 1;
    if (windowCount !== 1) problems.push(`expected one 0–1 min, observed ${windowCount}`);
    if (text.includes("0-1min")) problems.push("window echo 0-1min is still rendered");
    if (text.includes("23.462499999999995")) problems.push("raw float 23.462499999999995 is still rendered");
    if (problems.length > 0) return `${problems.join("; ")}; text ${JSON.stringify(text.slice(0, 240))}`;
    return null;
  });

  await probe.leg("974c", async (): Promise<LegVerdict> => {
    const fixture: CalcResult = {
      requiredCapacityAh: 100,
      momentaryEvents: [
        { label: "Inrush", amps: 76.66666666666667, startMinute: 0, durationSeconds: 60 },
        { label: "Trip", amps: 200, startMinute: 479, durationSeconds: 30 },
      ],
      dutyCycle: [{ description: "0-1min", startTime: 479, endTime: 480, currentA: 23.2 }],
    };
    const text = renderedText(renderCard(fixture));
    const problems: string[] = [];
    for (const wanted of ["76.7 A", "200 A", "0-1min"]) {
      if (!text.includes(wanted)) problems.push(`text is missing ${JSON.stringify(wanted)}`);
    }
    for (const forbidden of ["76.66666666666667", "200.0 A"]) {
      if (text.includes(forbidden)) problems.push(`text rendered ${JSON.stringify(forbidden)}`);
    }
    if (problems.length > 0) return `${problems.join("; ")}; text ${JSON.stringify(text.slice(0, 240))}`;
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-974 probe crashed: ${errorText(err)}`);
  probe.finish();
});
