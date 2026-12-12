/**
 * Value-and-unit location and quote checking over stored page text (EBATT-925 W1-4).
 * Pure: no I/O, no clock, no environment. Every exported function takes text.
 */

import {
  FIELD_LABEL_VARIANTS,
  numberSpellings,
  valueCandidates,
  type ValueCandidate,
} from "./field-value-variants";

export type FieldEvidenceStatus = "verified" | "not_found" | "scanned" | "not_checked";

export interface FieldEvidence {
  status: FieldEvidenceStatus;
  /** 1-based page number; present only when status === "verified". */
  page?: number;
  /** 1-based line within the reconstructed page text; present only when verified. */
  line?: number;
  /** The reconstructed line (or de-hyphenated pair), capped; present only when verified. */
  quote?: string;
}

export interface PageText {
  page: number;
  text: string;
  hasTextLayer: boolean;
}

/** The longest card quote kept in the tool output. */
export const QUOTE_MAX_CHARS = 200;

/** Shortest quote the check accepts, so a two-character quote cannot pass on any page. */
export const MIN_QUOTE_CHARS = 4;

/**
 * Display unit (the card's `FieldDef.unit`) -> the spellings a document may use,
 * longest first so alternation never stops at a prefix ("amps" before "amp").
 */
const UNIT_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  V: ["v dc", "vdc", "volts", "volt", "v"],
  A: ["amperes", "ampere", "amps", "amp", "a"],
  "°C": ["degrees c", "deg c", "degc", "°c", "c"],
  m: ["metres", "meters", "metre", "meter", "m"],
  hrs: ["hours", "hour", "hrs", "hr", "h"],
  yrs: ["years", "year", "yrs", "yr"],
  "%": ["per cent", "percent", "%"],
  "V/cell": ["volts per cell", "v per cell", "vpc", "v/cell"],
  W: ["watts", "watt", "w"],
  kW: ["kilowatts", "kilowatt", "kw"],
};

/**
 * Card fields the locator searches, with the unit the card displays. The card's
 * field lists are the source of the keys; the Sprint-3 test pins the two in sync.
 */
export const LOCATABLE_FIELDS: ReadonlyArray<{ key: string; unit?: string }> = [
  { key: "systemVoltage", unit: "V" },
  { key: "backupDuration", unit: "hrs" },
  { key: "totalContinuousLoad", unit: "A" },
  { key: "roomLength", unit: "m" },
  { key: "roomWidth", unit: "m" },
  { key: "roomHeight", unit: "m" },
  { key: "ambientTemperatureMin", unit: "°C" },
  { key: "ambientTemperatureMax", unit: "°C" },
  { key: "ambientTemperature", unit: "°C" },
  { key: "seismicZone" },
  { key: "altitude", unit: "m" },
  { key: "designLifeYears", unit: "yrs" },
  { key: "designMarginPercent", unit: "%" },
  { key: "agingFactor" },
  { key: "endOfDischargeVpc", unit: "V/cell" },
  { key: "preferredChemistry" },
  { key: "preferredManufacturer" },
];

/** Display fields whose value is not a single searchable scalar. */
export const NON_LOCATABLE_KEYS: readonly string[] = [
  "complianceStandards",
  "acceptableChemistries",
  "temperatureCompensation",
];

/** NFKC (which folds ligatures), de-hyphenation across a line break, whitespace, case. */
export function normaliseForMatch(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/-\s*\r?\n\s*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A pattern for the value with its unit, or null when nothing safe can be built. */
export function valuePattern(value: number | string, unit?: string): RegExp | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const variants = unit ? UNIT_VARIANTS[unit] : undefined;
    const suffix = variants ? `(?:\\s*(?:${variants.map(escapeRegExp).join("|")}))(?![a-z])` : "";
    // A digit or a decimal point before the value is a different number ("1.25" is not 25);
    // a digit or a decimal fraction after it is a different number ("1080" is not 108). A
    // sentence-ending period is allowed ("aging factor 1.25."), so the trailing guard is two
    // checks, not one character class.
    const numeral = numberSpellings(value).map(escapeRegExp).join("|");
    return new RegExp(
      `(?<!\\d)(?<!\\d\\.)(?:${numeral})(?!\\d)(?!\\.\\d)${suffix}`,
      "i",
    );
  }
  const needle = normaliseForMatch(value);
  if (needle.length < 2) return null;
  return new RegExp(`(?<![a-z0-9])${escapeRegExp(needle)}(?![a-z0-9])`, "i");
}

/** One alternation over the field's label spellings, or null when none is safe. */
export function labelPattern(labels: readonly string[]): RegExp | null {
  const parts = labels.map(normaliseForMatch).filter((label) => label.length >= 2);
  if (parts.length === 0) return null;
  return new RegExp(`(?<![a-z0-9])(?:${parts.map(escapeRegExp).join("|")})(?![a-z0-9])`, "i");
}

function quoteOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > QUOTE_MAX_CHARS ? `${flat.slice(0, QUOTE_MAX_CHARS - 1)}…` : flat;
}

/** Lines with a hyphenated pair joined, keeping the first line's 1-based number. */
function joinedLines(pageText: string): { line: number; text: string }[] {
  const raw = pageText.split(/\r?\n/);
  const out: { line: number; text: string }[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const joins = /-\s*$/.test(raw[index]) && index + 1 < raw.length;
    out.push({
      line: index + 1,
      text: joins ? `${raw[index].replace(/-\s*$/, "")}${raw[index + 1]}` : raw[index],
    });
    if (joins) index += 1;
  }
  return out;
}

/**
 * A value found in a line window that also holds one of the field's labels: the
 * line, the previous line plus it, then it plus the next, so a label or a unit
 * split by a line break still matches. A label alone never attributes a line.
 */
export function locateLabelledValueInPage(
  pageText: string,
  candidates: readonly ValueCandidate[],
  labels: readonly string[],
): { line: number; quote: string } | null {
  const labelRe = labelPattern(labels);
  const anchors = candidates
    .map((candidate) => valuePattern(candidate.value))
    .filter((pattern): pattern is RegExp => pattern !== null);
  const full = candidates
    .map((candidate) => valuePattern(candidate.value, candidate.unit))
    .filter((pattern): pattern is RegExp => pattern !== null);
  if (!labelRe || anchors.length === 0 || full.length === 0) return null;

  const lines = joinedLines(pageText);
  for (let index = 0; index < lines.length; index += 1) {
    if (!anchors.some((pattern) => pattern.test(normaliseForMatch(lines[index].text)))) continue;
    const windows = [
      [index],
      index > 0 ? [index - 1, index] : [],
      index + 1 < lines.length ? [index, index + 1] : [],
    ];
    for (const window of windows) {
      if (window.length === 0) continue;
      const text = window.map((lineIndex) => lines[lineIndex].text).join(" ");
      const normalised = normaliseForMatch(text);
      if (labelRe.test(normalised) && full.some((pattern) => pattern.test(normalised))) {
        return { line: lines[index].line, quote: quoteOf(text) };
      }
    }
  }
  return null;
}

/**
 * First line of `pageText` that holds `value` with `unit`. A line ending in a
 * hyphen is tested joined to the next line, and the quote is the joined pair.
 */
export function locateValueInPage(
  pageText: string,
  value: number | string,
  unit?: string,
): { line: number; quote: string } | null {
  const pattern = valuePattern(value, unit);
  if (!pattern) return null;
  const lines = pageText.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const current = lines[index];
    const joinsNext = /-\s*$/.test(current) && index + 1 < lines.length;
    const candidate = joinsNext
      ? `${current.replace(/-\s*$/, "")}${lines[index + 1]}`
      : current;
    if (pattern.test(normaliseForMatch(candidate))) {
      return { line: index + 1, quote: quoteOf(candidate) };
    }
  }
  return null;
}

/** True when `quote` appears in `pageText` after the same normalisation. */
export function checkQuoteOnPage(pageText: string, quote: string): boolean {
  const needle = normaliseForMatch(quote);
  return needle.length >= MIN_QUOTE_CHARS && normaliseForMatch(pageText).includes(needle);
}

/** Labelled window over every page first, then the card's own value+unit bare hit. */
function locateField(
  field: { key: string; unit?: string },
  value: number | string,
  params: Record<string, unknown>,
  pages: readonly PageText[],
): FieldEvidence | undefined {
  const labels = FIELD_LABEL_VARIANTS[field.key];
  if (labels) {
    const candidates = valueCandidates(field, value, params);
    for (const page of pages) {
      const hit = locateLabelledValueInPage(page.text, candidates, labels);
      if (hit) return { status: "verified", page: page.page, line: hit.line, quote: hit.quote };
    }
  }
  for (const page of pages) {
    const hit = locateValueInPage(page.text, value, field.unit);
    if (hit) return { status: "verified", page: page.page, line: hit.line, quote: hit.quote };
  }
  return undefined;
}

/**
 * One evidence entry per display value present in `params`. A value found on a
 * page is verified; otherwise the status says why nothing could be checked.
 */
export function buildFieldEvidence(
  params: Record<string, unknown>,
  pages: readonly PageText[],
): Record<string, FieldEvidence> {
  const out: Record<string, FieldEvidence> = {};
  const anyText = pages.some((page) => page.hasTextLayer);

  for (const field of LOCATABLE_FIELDS) {
    const value = params[field.key];
    if (value === null || value === undefined) continue;
    if (typeof value !== "number" && typeof value !== "string") {
      out[field.key] = { status: "not_checked" };
      continue;
    }
    const found = locateField(field, value, params, pages);
    out[field.key] =
      found ??
      (pages.length === 0
        ? { status: "not_checked" }
        : anyText
          ? { status: "not_found" }
          : { status: "scanned" });
  }

  for (const key of NON_LOCATABLE_KEYS) {
    if (params[key] !== null && params[key] !== undefined) {
      out[key] = { status: "not_checked" };
    }
  }
  return out;
}
