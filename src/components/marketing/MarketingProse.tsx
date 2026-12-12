import type { ReactElement, ReactNode } from "react";

/**
 * The prose container and the table the marketing routes share (programme eboss-site-2026-10,
 * EBATT-573). Server components, with no "use client".
 *
 * There is no typography plugin (tailwind.config.ts) and this item adds no dependency, so the
 * container styles its own descendants. Body text is --foreground-muted; headings, <strong> and
 * table headers are --foreground; links are --accent-light. Each is at least 4.5:1 on the body's
 * --background-secondary under both palettes (EBATT-573 §2.3). Prose headings are <h3>. Descendant
 * tables get MarketingTable's padding, rules and colours (not its align-top or font weights), but
 * a wrapper cannot add `scope` to them.
 *
 * P03 to P06 and P09 import from this path. Extend it; never rename or move it.
 * `groups` added by EBATT-578 for /methodology/adr; extend, never rename.
 */
const PROSE_CLASSES = [
  "max-w-[68ch] leading-relaxed text-[color:var(--foreground-muted)]",
  "[&_p]:mb-4 [&_ul]:mb-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:mb-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:mb-1",
  "[&_h3]:mb-3 [&_h3]:mt-8 [&_h3]:font-display [&_h3]:text-xl [&_h3]:text-foreground [&_strong]:text-foreground",
  "[&_a]:text-[color:var(--accent-light)] [&_a]:underline [&_a]:underline-offset-2",
  "[&_table]:mb-6 [&_table]:w-full [&_table]:border-collapse [&_table]:text-left [&_tr]:border-b",
  "[&_tr]:border-[color:var(--border)] [&_th]:py-3 [&_th]:pr-4 [&_th]:text-foreground [&_td]:py-3 [&_td]:pr-4",
].join(" ");

export function MarketingProse({ children }: { children: ReactNode }) {
  return <div className={PROSE_CLASSES}>{children}</div>;
}

export interface MarketingTableGroup {
  /** Visible group label: one <th scope="rowgroup"> spanning every column. Omit for none. */
  label?: string;
  rows: ReadonlyArray<readonly ReactNode[]>;
}

export interface MarketingTableProps {
  /** The table's accessible name, rendered visually hidden. */
  caption: string;
  /**
   * Column headings, each a <th scope="col">. An empty string renders an empty <td>, for the
   * corner cell above the row headings. Omit for a table with no header row.
   */
  columns?: readonly string[];
  /** Body rows. Cell 0 of each row is its <th scope="row">; the others are <td>. */
  rows?: ReadonlyArray<readonly ReactNode[]>;
  /** Instead of `rows`: one <tbody> per group, in order, ruled apart (EBATT-578, /methodology/adr). */
  groups?: readonly MarketingTableGroup[];
  /**
   * Below 720 px, stack each row into one column (EBATT-919 Sprint 5; the Main and Phone frames).
   * CSS only — the element stays a <table>. Default false keeps the output byte-identical.
   */
  stackBelow720?: boolean;
}

const ROW_CLASS = "border-b border-[color:var(--border)]";
const TABLE_CLASS = "mb-6 w-full border-collapse text-left text-[color:var(--foreground-muted)]";
const BODY_RULED = "border-t-2 border-[color:var(--border)]";
const ROWGROUP_CLASS = "pb-2 pr-4 pt-6 font-display text-lg text-foreground";
const TH_CLASS = "py-3 pr-4 align-top font-medium text-foreground";
const TD_CLASS = "py-3 pr-4 align-top";

/** One column below 720 px (frames/Main.dc.html:19, frames/Phone.dc.html): CSS only, still a <table>. */
const STACK_TABLE = "max-[720px]:block";
const STACK_HEAD = "max-[720px]:hidden";
const STACK_BODY = "max-[720px]:block";
const STACK_ROW = "max-[720px]:block";
const STACK_CELL = "max-[720px]:block max-[720px]:pr-0";

/** Joins class names; an empty list returns undefined so the class attribute stays absent. */
function classes(...parts: ReadonlyArray<string | false | undefined>): string | undefined {
  const joined = parts.filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}

/** The scroll wrapper is a focusable region named by the caption, so a keyboard can scroll an overflowing table (#1335). */
const TABLE_REGION_CLASS =
  "overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-light)]";

/** One <tbody>. The first body carries no class, so rows-only output is unchanged. */
function TableBody({ group, width, ruled, stack }: {
  group: MarketingTableGroup; width: number; ruled: boolean; stack: boolean;
}): ReactElement {
  return (
    <tbody className={classes(ruled && BODY_RULED, stack && STACK_BODY)}>
      {group.label ? (
        <tr className={classes(ROW_CLASS, stack && STACK_ROW)}>
          <th scope="rowgroup" colSpan={width} className={classes(ROWGROUP_CLASS, stack && STACK_CELL)}>
            {group.label}
          </th>
        </tr>
      ) : null}
      {group.rows.map((cells, r) => (
        <tr key={r} className={classes(ROW_CLASS, stack && STACK_ROW)}>
          {cells.map((cell, i) =>
            i === 0 ? (
              <th key={i} scope="row" className={classes(TH_CLASS, stack && STACK_CELL)}>
                {cell}
              </th>
            ) : (
              <td key={i} className={classes(TD_CLASS, stack && STACK_CELL)}>
                {cell}
              </td>
            ),
          )}
        </tr>
      ))}
    </tbody>
  );
}

export function MarketingTable({
  caption, columns, rows, groups, stackBelow720 = false,
}: MarketingTableProps): ReactElement {
  const bodies = groups ?? [{ rows: rows ?? [] }];
  const width = columns?.length ?? Math.max(0, ...bodies.flatMap((b) => b.rows.map((r) => r.length)));
  return (
    <div tabIndex={0} role="region" aria-label={caption} className={TABLE_REGION_CLASS}>
      <table className={`${TABLE_CLASS}${stackBelow720 ? ` ${STACK_TABLE}` : ""}`}>
        <caption className="sr-only">{caption}</caption>
        {columns ? (
          <thead className={stackBelow720 ? STACK_HEAD : undefined}>
            <tr className={ROW_CLASS}>
              {columns.map((heading, i) =>
                heading === "" ? (
                  <td key={i} />
                ) : (
                  <th key={i} scope="col" className="py-3 pr-4 font-semibold text-foreground">
                    {heading}
                  </th>
                ),
              )}
            </tr>
          </thead>
        ) : null}
        {bodies.map((b, i) => (
          <TableBody key={i} group={b} width={width} ruled={i > 0} stack={stackBelow720} />
        ))}
      </table>
    </div>
  );
}
