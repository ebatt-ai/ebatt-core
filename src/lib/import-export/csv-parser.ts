/**
 * CSV parser for battery data import (EBATT-009).
 * RFC 4180 subset: handles quoted fields, CRLF/LF, UTF-8 BOM.
 * No external dependencies.
 */

export interface CsvParseResult {
  headers: string[];
  rows: Record<string, string>[];
}

const UTF8_BOM = "\uFEFF";

/**
 * Parse a CSV string into headers and row objects.
 * Handles: quoted fields, embedded commas, embedded newlines in quotes,
 * doubled quotes ("" inside quoted fields), CRLF/LF, UTF-8 BOM.
 */
export function parseCsv(input: string): CsvParseResult {
  if (!input || input.trim().length === 0) {
    return { headers: [], rows: [] };
  }

  let text = input;
  if (text.startsWith(UTF8_BOM)) {
    text = text.slice(1);
  }

  const records = parseRecords(text);
  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0].map((h) => h.trim().toLowerCase());
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < records.length; i++) {
    const fields = records[i];
    if (fields.length === 1 && fields[0].trim() === "") {
      continue;
    }
    const row: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = j < fields.length ? fields[j].trim() : "";
    }
    rows.push(row);
  }

  return { headers, rows };
}

/**
 * Parse CSV text into an array of records (each record is an array of fields).
 * Implements RFC 4180 field parsing with quoted field support.
 */
function parseRecords(text: string): string[][] {
  const records: string[][] = [];
  let pos = 0;
  const len = text.length;

  while (pos < len) {
    const { fields, nextPos } = parseRecord(text, pos, len);
    records.push(fields);
    pos = nextPos;
  }

  return records;
}

function parseRecord(
  text: string,
  start: number,
  len: number,
): { fields: string[]; nextPos: number } {
  const fields: string[] = [];
  let pos = start;

  while (pos < len) {
    if (text[pos] === '"') {
      const result = parseQuotedField(text, pos, len);
      fields.push(result.value);
      pos = result.nextPos;
    } else {
      const result = parseUnquotedField(text, pos, len);
      fields.push(result.value);
      pos = result.nextPos;
    }

    if (pos >= len) {
      break;
    }
    if (text[pos] === ",") {
      pos++;
      if (pos >= len) {
        fields.push("");
      }
      continue;
    }
    if (text[pos] === "\r" && pos + 1 < len && text[pos + 1] === "\n") {
      pos += 2;
      break;
    }
    if (text[pos] === "\n") {
      pos += 1;
      break;
    }
  }

  return { fields, nextPos: pos };
}

function parseQuotedField(
  text: string,
  start: number,
  len: number,
): { value: string; nextPos: number } {
  let pos = start + 1;
  let value = "";

  while (pos < len) {
    if (text[pos] === '"') {
      if (pos + 1 < len && text[pos + 1] === '"') {
        value += '"';
        pos += 2;
      } else {
        pos++;
        break;
      }
    } else {
      value += text[pos];
      pos++;
    }
  }

  return { value, nextPos: pos };
}

function parseUnquotedField(
  text: string,
  start: number,
  len: number,
): { value: string; nextPos: number } {
  let pos = start;
  let value = "";

  while (pos < len) {
    const ch = text[pos];
    if (ch === "," || ch === "\r" || ch === "\n") {
      break;
    }
    value += ch;
    pos++;
  }

  return { value, nextPos: pos };
}
