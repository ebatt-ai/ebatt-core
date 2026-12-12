"use client";

/**
 * EBATT-931 Sprint 1 — the one block renderer both chat bubbles use.
 *
 * Both `CosmicChatMessage` and `LegacyChatMessage` used to inline a `renderText`
 * that understood only newlines and `**bold**`, so a model reply containing
 * `## Result`, a pipe table or a list printed its markup characters verbatim.
 * This module parses headings (#, ##, ###), GFM-style pipe tables (a separator
 * row is required), unordered and ordered lists, bold and line breaks, and
 * returns React elements. Every text segment is a React child, so raw HTML in a
 * reply is escaped: there is no `dangerouslySetInnerHTML` path.
 *
 * The streaming path is unchanged: `StreamingTextRenderer` paints raw characters
 * and swaps to this renderer through `renderFinal` when its buffer drains.
 *
 * EBATT-973 (#3345): the run-3 replies exposed three narrow recognition rules.
 * A delimiter row now accepts one or more hyphens per cell (with optional
 * alignment colons) and must match the header row in cell count, so `|--|--|`
 * and the single-column `|---|` are tables while a bare `---` under a two-cell
 * header is not. List markers may be indented, and an empty item (`3.` / `3. `)
 * keeps its list open but renders nothing. An ordered `<li>` keeps the number
 * the model wrote via `value`, so a surviving "option 3" still reads 3.
 */
import React from "react";

const HEADING = /^(#{1,3})\s+(.+?)\s*$/;
// EBATT-973 (#3345): GFM list markers may be indented, and an empty item ("3." / "3. ") is a
// list item with no content — matched so the list is not broken, then dropped by the list branch.
const UNORDERED = /^\s*[-*+](?:\s+(.*))?$/;
// Group 1 is the source number (amendment A4), group 2 the content.
const ORDERED = /^\s*(\d+)\.(?:\s+(.*))?$/;
// EBATT-973 (#3345): a GFM delimiter cell is one or more hyphens with optional alignment colons.
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

function inline(text: string, key: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/).map((segment, i) => {
    if (segment.startsWith("**") && segment.endsWith("**")) {
      return <strong key={`${key}-${i}`}>{segment.slice(2, -2)}</strong>;
    }
    return segment;
  });
}

function plainLines(lines: string[], key: string): React.ReactNode[] {
  return lines.map((line, i) => (
    <span key={`${key}-${i}`}>
      {i > 0 && <br />}
      {inline(line, `${key}-${i}`)}
    </span>
  ));
}

function isTableStart(lines: string[], i: number): boolean {
  const header = lines[i];
  const separator = lines[i + 1];
  if (!header?.includes("|") || separator === undefined) return false;
  if (!TABLE_SEPARATOR.test(separator)) return false;
  // GFM: the delimiter row must match the header row in cell count. Without this, the loosened
  // separator would table-ise a "---" line under a two-cell header.
  return cells(separator).length === cells(header).length;
}

function isBlockStart(lines: string[], i: number): boolean {
  const line = lines[i];
  return HEADING.test(line) || UNORDERED.test(line) || ORDERED.test(line) || isTableStart(lines, i);
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function renderChatMarkdown(text: string): React.ReactNode[] {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let n = 0;
  while (i < lines.length) {
    const line = lines[i];
    const key = `md-${n++}`;
    const heading = HEADING.exec(line);
    if (heading) {
      const content = inline(heading[2], key);
      const level = heading[1].length;
      blocks.push(
        level === 1 ? (
          <h1 key={key} className="text-lg font-semibold">
            {content}
          </h1>
        ) : level === 2 ? (
          <h2 key={key} className="text-base font-semibold">
            {content}
          </h2>
        ) : (
          <h3 key={key} className="text-sm font-semibold">
            {content}
          </h3>
        ),
      );
      i += 1;
      continue;
    }
    if (isTableStart(lines, i)) {
      const header = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(cells(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={key} className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left">
                {header.map((cell, c) => (
                  <th key={c} className="border-b border-[--rim]/30 pb-1 pr-3 font-semibold">
                    {inline(cell, `${key}-h${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r} className="border-t border-[--rim]/20 align-top">
                  {header.map((_, c) => (
                    <td key={c} className="py-1 pr-3">
                      {inline(row[c] ?? "", `${key}-r${r}c${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const unordered = UNORDERED.exec(line);
    const ordered = ORDERED.exec(line);
    if (unordered || ordered) {
      const orderedList = ordered !== null;
      const pattern = orderedList ? ORDERED : UNORDERED;
      const contentGroup = orderedList ? 2 : 1;
      const items: Array<{ number: number | null; content: string }> = [];
      while (i < lines.length) {
        const match = pattern.exec(lines[i]);
        if (!match) break;
        const content = (match[contentGroup] ?? "").trim();
        // EBATT-973 (#3345): an empty item keeps the list open but renders nothing.
        if (content !== "") {
          items.push({ number: orderedList ? Number(match[1]) : null, content });
        }
        i += 1;
      }
      if (items.length > 0) {
        const children = items.map((item, j) => (
          <li key={`${key}-${j}`} value={item.number ?? undefined}>
            {inline(item.content, `${key}-${j}`)}
          </li>
        ));
        blocks.push(
          orderedList ? (
            <ol key={key} className="list-decimal pl-5">
              {children}
            </ol>
          ) : (
            <ul key={key} className="list-disc pl-5">
              {children}
            </ul>
          ),
        );
      }
      continue;
    }
    const plain: string[] = [];
    while (i < lines.length && !isBlockStart(lines, i)) {
      plain.push(lines[i]);
      i += 1;
    }
    blocks.push(...plainLines(plain, key));
  }
  return blocks;
}

export function ChatMarkdown({ text }: { text: string }): React.ReactElement {
  return <>{renderChatMarkdown(text)}</>;
}
