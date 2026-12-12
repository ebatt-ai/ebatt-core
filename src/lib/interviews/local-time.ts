/**
 * Stored D1 timestamps, formatted for the reader (EBATT-838, #2686).
 *
 * D1 stores `datetime('now')` as `YYYY-MM-DD HH:MM:SS` in UTC with no zone suffix, which
 * ECMAScript parses as local time; a zone-less value is therefore read as UTC before formatting.
 * EBATT-835 (#2644) shipped the calendar-day form (`localDayText`) for the respondent screens;
 * this module owns it and adds the console's date-and-time form. The zone name comes from the
 * `en-NZ` table so it does not depend on the browser's UI locale: Pacific/Auckland renders NZDT or
 * NZST (owner ruling 2026-12-01). A zone without an `en-NZ` short name renders its GMT offset, e.g.
 * `GMT-8`; the zone is still named. An unparseable value is returned unchanged, so a malformed
 * stamp can never render "NaN".
 */
const ZONE_LOCALE = "en-NZ";

/** A D1 `datetime('now')` stamp carries no zone; ECMAScript would read it as local time. */
function storedInstant(stored: string): number {
  const trimmed = stored.trim();
  if (trimmed === "") return Number.NaN;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const iso = trimmed.includes(" ") ? trimmed.replace(" ", "T") : trimmed;
  return Date.parse(hasZone ? iso : `${iso}Z`);
}

/** The formatted parts, or null when the stored value cannot be read as an instant. */
function storedParts(
  stored: string,
  options: Intl.DateTimeFormatOptions,
): ReadonlyMap<string, string> | null {
  const instant = storedInstant(stored);
  if (Number.isNaN(instant)) return null;
  const parts = new Intl.DateTimeFormat(ZONE_LOCALE, options).formatToParts(new Date(instant));
  return new Map(parts.map((part): [string, string] => [part.type, part.value]));
}

function pick(parts: ReadonlyMap<string, string>, type: string): string {
  return parts.get(type) ?? "";
}

/**
 * EBATT-835 (#2644): the calendar day the respondent saw, in their own time zone. The output keeps
 * the shipped `YYYY-MM-DD` shape (decision D-5), never a locale-formatted date. An unparseable value
 * is returned unchanged.
 */
export function localDayText(stored: string, timeZone?: string): string {
  const parts = storedParts(stored, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(timeZone === undefined ? {} : { timeZone }),
  });
  if (parts === null) return stored;
  const year = pick(parts, "year");
  const month = pick(parts, "month");
  const day = pick(parts, "day");
  return year === "" || month === "" || day === "" ? stored : `${year}-${month}-${day}`;
}

/**
 * EBATT-838 (#2686): the stored instant as the viewer's local `YYYY-MM-DD HH:MM:SS <zone>`.
 * `timeZone` defaults to the browser's zone; the zone abbreviation comes from the `en-NZ` table.
 * An unparseable value is returned unchanged.
 */
export function localDateTimeText(stored: string, timeZone?: string): string {
  const parts = storedParts(stored, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZoneName: "short",
    ...(timeZone === undefined ? {} : { timeZone }),
  });
  if (parts === null) return stored;
  const year = pick(parts, "year");
  const month = pick(parts, "month");
  const day = pick(parts, "day");
  const hour = pick(parts, "hour");
  const minute = pick(parts, "minute");
  const second = pick(parts, "second");
  const zone = pick(parts, "timeZoneName");
  if ([year, month, day, hour, minute, second, zone].some((value) => value === "")) return stored;
  return `${year}-${month}-${day} ${hour}:${minute}:${second} ${zone}`;
}
