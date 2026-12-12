/**
 * The index row of each adr/ADR-NNN-*.md, parsed from the record's own header (EBATT-578).
 * Pure: no fs, no markdown library. Used by scripts/generate-adr-content.ts and the §8.A probe.
 *
 * Fails loudly (APPENDIX-CORRECTIONS-2026-10-03, "Addition for P09"): a record whose number,
 * title or status cannot be parsed throws AdrParseError naming the file, so the generator exits
 * non-zero rather than under-count /trust. No skipping, no defaults, no invented or mtime dates.
 */

export interface AdrRow {
  /** Filename stem, e.g. "ADR-012-battery-multi-tenancy". Routes and rows key on this. */
  slug: string;
  /** "012". Two records share 012, so the number is never a key. */
  number: string;
  /** H1 text after "ADR-NNN" and its separator (em dash or colon), backticks removed. */
  title: string;
  /** The whole Status value, bold markers removed. The detail page shows it in the body. */
  status: string;
  /** Its first clause: the index's Status column. */
  statusSummary: string;
  /** First YYYY-MM-DD of the Date field, else of the Status value, else null. */
  date: string | null;
}

export class AdrParseError extends Error {
  constructor(file: string, problem: string) {
    super(`${file}: ${problem}. Fix the parser or the record; never skip it.`);
    this.name = "AdrParseError";
  }
}

const RECORD_FILE = /^(ADR-(\d{3})-[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const H1 = /^# ADR-(\d{3})\s*(?:—|:)\s*(.+)$/;
/** `**Status:** X`, `- **Status:** X` */
const FIELD_LINE = /^(?:- )?\*\*(Status|Date):\*\*\s*(.*)$/;
/** `| **Status** | X |` */
const FIELD_ROW = /^\|\s*\*\*(Status|Date)\*\*\s*\|\s*(.*?)\s*\|\s*$/;
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const STATUS_WORD = /^(Accepted|Proposed|Deprecated|Superseded)\b/;

/** True for a record; false for ADR-INDEX.md and non-ADR files; throws for a misnamed ADR file. */
export function isAdrRecordFile(name: string): boolean {
  if (RECORD_FILE.test(name)) return true;
  if (name === "ADR-INDEX.md" || !name.startsWith("ADR-")) return false;
  throw new AdrParseError(name, "starts with ADR- but is not ADR-NNN-kebab-case.md");
}

/** Parses one record's header into its index row; throws AdrParseError naming the file. */
export function parseAdrRecord(file: string, markdown: string): AdrRow {
  const name = RECORD_FILE.exec(file);
  if (!name) throw new AdrParseError(file, "not an ADR-NNN-*.md filename");
  const lines = markdown.split("\n");
  const end = lines.findIndex((line) => line.startsWith("## "));
  const header = end === -1 ? lines : lines.slice(0, end);
  const h1 = header.map((line) => H1.exec(line)).find((m) => m !== null);
  if (!h1) throw new AdrParseError(file, "no '# ADR-NNN — Title' or '# ADR-NNN: Title' line");
  if (h1[1] !== name[2]) throw new AdrParseError(file, `H1 says ADR-${h1[1]}, filename says ADR-${name[2]}`);
  const title = h1[2].replace(/`/g, "").trim();
  if (!title) throw new AdrParseError(file, "empty title");
  const fields = new Map<string, string>();
  for (const line of header) {
    const m = FIELD_LINE.exec(line) ?? FIELD_ROW.exec(line);
    if (m && !fields.has(m[1])) fields.set(m[1], m[2].replace(/\*\*/g, "").trim());
  }
  const status = fields.get("Status") ?? "";
  const statusSummary = status.split(/[:—–(;,.]/)[0].trim();
  if (!STATUS_WORD.test(statusSummary)) {
    throw new AdrParseError(file, `status "${status.slice(0, 60)}" does not open with Accepted, Proposed, Deprecated or Superseded`);
  }
  const date = ISO_DATE.exec(fields.get("Date") ?? "")?.[1] ?? ISO_DATE.exec(status)?.[1] ?? null;
  return { slug: name[1], number: name[2], title, status, statusSummary, date };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Newest first; undated last; ties by number descending, then slug (both ADR-012s kept). */
export function sortNewestFirst(rows: readonly AdrRow[]): AdrRow[] {
  return [...rows].sort((a, b) => cmp(b.date ?? "", a.date ?? "") || cmp(b.number, a.number) || cmp(a.slug, b.slug));
}
