/**
 * Report dates printed in the zone of the person who prints them, with the
 * IANA zone named (OD-52 c). No React, @react-pdf, DOM or Node imports: this
 * module is read from client PDF components, from the design-package compiler,
 * and from surfaces a Worker may import.
 */

export interface ReportDateStamp {
  /** Calendar date in the zone: "2026-12-09". */
  isoDate: string;
  /** Date and minute in the zone: "2026-12-09 11:30"; a date-only input keeps the date alone. */
  isoDateTime: string;
  /** The resolved IANA zone: "Pacific/Auckland" (or "UTC"). */
  timeZone: string;
  /** File-name-safe zone token: "Pacific-Auckland". */
  zoneSlug: string;
  /** File-name stamp: "2026-12-09-Pacific-Auckland". */
  fileStamp: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The IANA zone of the runtime that prints the report; "UTC" when it cannot name one. */
export function reportTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && zone.length > 0 ? zone : "UTC";
}

function resolveTimeZone(requested?: string): string {
  const zone = requested && requested.length > 0 ? requested : reportTimeZone();
  try {
    // Validate the name, then keep it: returning `resolvedOptions().timeZone`
    // would canonicalise an alias (`America/Argentina/Buenos_Aires` →
    // `America/Buenos_Aires` on current ICU) and print a zone the caller did
    // not name. The default path is already canonical (`reportTimeZone()`).
    new Intl.DateTimeFormat("en-GB", { timeZone: zone }).resolvedOptions();
    return zone;
  } catch {
    return "UTC";
  }
}

function toInstant(value: Date | number | string): Date {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? new Date() : value;
  }
  if (typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Stamps an instant (or a stored `savedAt`) in the printer's zone. A date-only
 * string is a calendar date and prints as stored, never shifted.
 */
export function reportDateStamp(
  value: Date | number | string = new Date(),
  timeZone?: string,
): ReportDateStamp {
  const zone = resolveTimeZone(timeZone);
  const zoneSlug = zone.replace(/\//g, "-");

  // A stored calendar date has no instant to convert; it prints as stored.
  if (typeof value === "string" && DATE_ONLY.test(value)) {
    return {
      isoDate: value,
      isoDateTime: value,
      timeZone: zone,
      zoneSlug,
      fileStamp: `${value}-${zoneSlug}`,
    };
  }

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(toInstant(value));

  const part = (type: string): string =>
    parts.find((entry) => entry.type === type)?.value ?? "";

  const isoDate = `${part("year")}-${part("month")}-${part("day")}`;
  return {
    isoDate,
    isoDateTime: `${isoDate} ${part("hour")}:${part("minute")}`,
    timeZone: zone,
    zoneSlug,
    fileStamp: `${isoDate}-${zoneSlug}`,
  };
}

/** A printed date: "2026-12-09 (Pacific/Auckland)". */
export function reportDateLabel(
  value: Date | number | string = new Date(),
  timeZone?: string,
): string {
  const stamp = reportDateStamp(value, timeZone);
  return `${stamp.isoDate} (${stamp.timeZone})`;
}

/** A printed date and minute: "2026-12-09 11:30 (Pacific/Auckland)". */
export function reportDateTimeLabel(
  value: Date | number | string = new Date(),
  timeZone?: string,
): string {
  const stamp = reportDateStamp(value, timeZone);
  return `${stamp.isoDateTime} (${stamp.timeZone})`;
}

/** A file-name stamp: "2026-12-09-Pacific-Auckland". */
export function reportFileStamp(
  value: Date | number | string = new Date(),
  timeZone?: string,
): string {
  return reportDateStamp(value, timeZone).fileStamp;
}
