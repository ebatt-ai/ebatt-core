/**
 * EBATT-711 Sprint 4 (spec §4.5): the reviewer action's request boundary. Reads the descriptors,
 * never the database; plain plumbing, no `server-only` (the Sprint 2 precedent).
 *
 * `checkReviewRequest` adds the six rules the shape cannot express, each issue naming its path so a
 * 400 carries `details.issues`: unique row ids; the exact attested key set per table and each
 * column's kind (`number` takes a number or null, `text` a string or null); EBATT-715's set rules
 * (integer ids, the attested sets present and nothing else, tuple width, unique key columns, the
 * per-set row bound); `verified` needs `evidence.documentId` or all of title/date/https source;
 * `flagged`/`unreviewed` need a note.
 */
import { z } from "zod";
import { attestedSets, REVIEW_DESCRIPTORS } from "./descriptors";
import { REVIEW_ROWS_MAX } from "./review-write";
import { REVIEW_STATUSES, REVIEWABLE_TABLES } from "./types";

const ROW_ID_MAX = 128;
const TEXT_VALUE_MAX = 2000;
const TITLE_MAX = 300;
const URL_MAX = 2048;
const NOTE_MAX = 2000;
/** A set tuple's widest legal column list; the per-set bound is `AttestedSet.maxRows`. */
const SET_COLUMNS_MAX = 8;
/** Shape-level ceiling on one set's rows, keeping a single request body under a few megabytes. */
const SET_ROWS_MAX = 500;
/** An INTEGER row id as a canonical decimal string: no sign, no leading zero, no padding. */
const CANONICAL_INTEGER_ID = /^[1-9][0-9]*$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** A `YYYY-MM-DD` that names a real day: the UTC round trip rejects 2026-02-30 and 2026-13-01. */
function isCalendarDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const attestedValue = z.union([z.string().max(TEXT_VALUE_MAX), z.number().finite(), z.null()]);
const setTuple = z.array(z.number().finite()).min(1).max(SET_COLUMNS_MAX);
const reviewRow = z
  .object({
    id: z.string().trim().min(1).max(ROW_ID_MAX),
    attested: z.record(z.string(), attestedValue),
    sets: z.record(z.string(), z.array(setTuple).max(SET_ROWS_MAX)).optional(),
  })
  .strict();
const evidenceShape = z
  .object({
    documentId: z.string().trim().min(1).max(ROW_ID_MAX).optional(),
    title: z.string().trim().min(1).max(TITLE_MAX).optional(),
    documentDate: z.string().regex(ISO_DATE).refine(isCalendarDate, "documentDate is not a calendar date").optional(),
    sourceUrl: z.string().url().max(URL_MAX).refine((url) => url.startsWith("https://"), "sourceUrl must be https").optional(),
    sha256: z.string().regex(SHA256_HEX).optional(),
  })
  .strict();

const reviewRequestShape = z
  .object({
    table: z.enum(REVIEWABLE_TABLES),
    status: z.enum(REVIEW_STATUSES),
    rows: z.array(reviewRow).min(1).max(REVIEW_ROWS_MAX),
    evidence: evidenceShape.optional(),
    note: z.string().trim().min(1).max(NOTE_MAX).optional(),
  })
  .strict();

type ReviewRequestShape = z.infer<typeof reviewRequestShape>;

/** The refinement-context member checkReviewRequest uses; zod 3's and zod 4's contexts both satisfy it. */
interface IssueSink {
  addIssue(issue: { code: "custom"; path: (string | number)[]; message: string }): void;
}

/** §4.5's six rules, in order. */
function checkReviewRequest(request: ReviewRequestShape, ctx: IssueSink): void {
  const descriptor = REVIEW_DESCRIPTORS[request.table];
  const columns = descriptor.columns;
  const kinds = new Map(columns.map((column) => [column.column, column.kind]));
  const sets = attestedSets(request.table);
  const seen = new Set<string>();
  const issue = (path: (string | number)[], message: string): void =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

  request.rows.forEach((row, index) => {
    const at = (key: string): (string | number)[] => ["rows", index, "attested", key];
    if (seen.has(row.id)) issue(["rows", index, "id"], `row id ${row.id} is repeated; rows must be unique`);
    seen.add(row.id);
    for (const column of columns) {
      if (!(column.column in row.attested)) issue(at(column.column), `missing attested value for ${column.column}`);
    }
    for (const [key, value] of Object.entries(row.attested)) {
      const kind = kinds.get(key);
      if (kind === undefined) issue(at(key), `${key} is not an attested column of ${request.table}`);
      else if (value !== null && kind === "number" && typeof value !== "number") issue(at(key), `${key} is a number column`);
      else if (value !== null && kind === "text" && typeof value !== "string") issue(at(key), `${key} is a text column`);
    }

    // Rule 1: an INTEGER-keyed table sends canonical decimal strings.
    if (descriptor.integerIds === true && !CANONICAL_INTEGER_ID.test(row.id)) {
      issue(["rows", index, "id"], `${request.table} row ids are positive integers without leading zeros`);
    }
    // Rule 2: a table with no attested sets refuses `sets` outright.
    if (sets.length === 0) {
      if (row.sets !== undefined) issue(["rows", index, "sets"], `${request.table} has no attested sets`);
      return;
    }
    // Rule 3: every attested set present (and nothing else; an unknown key is refused below).
    const reported = row.sets ?? {};
    for (const set of sets) {
      const tuples = reported[set.key];
      if (tuples === undefined) {
        issue(["rows", index, "sets", set.key], `missing attested set ${set.key}`);
        continue;
      }
      const seenKeys = new Set<string>();
      tuples.forEach((tuple, tupleIndex) => {
        // Rule 4: exactly one number per set column.
        if (tuple.length !== set.columns.length) {
          issue(
            ["rows", index, "sets", set.key, tupleIndex],
            `${set.key} tuples have ${set.columns.length} numbers, got ${tuple.length}`,
          );
        }
        // Rule 5: the key columns identify a tuple.
        const keyValues = tuple.slice(0, set.keyColumnCount).join(",");
        if (seenKeys.has(keyValues)) {
          issue(["rows", index, "sets", set.key, tupleIndex], "repeated end voltage and duration");
        }
        seenKeys.add(keyValues);
      });
      // Rule 6: the descriptor's own row bound.
      if (tuples.length > set.maxRows) {
        issue(["rows", index, "sets", set.key], `${set.key} has at most ${set.maxRows} rows`);
      }
    }
    for (const key of Object.keys(reported)) {
      if (!sets.some((set) => set.key === key)) {
        issue(["rows", index, "sets", key], `${key} is not an attested set of ${request.table}`);
      }
    }
  });

  const evidence = request.evidence;
  const cited =
    evidence?.title !== undefined && evidence.documentDate !== undefined && evidence.sourceUrl !== undefined;
  if (request.status === "verified" && evidence?.documentId === undefined && !cited) {
    issue(["evidence"], "verified needs a documentId, or title, documentDate and sourceUrl");
  }
  if ((request.status === "flagged" || request.status === "unreviewed") && request.note === undefined) {
    issue(["note"], `${request.status} needs a note saying why`);
  }
}

/** The POST /api/v1/admin/catalogue/reviews body (spec §4.5); `ReviewRequest` is its parsed type. */
export const reviewRequestSchema = reviewRequestShape.superRefine(checkReviewRequest);
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;
