// issue-date.ts — EBATT-755 (DL-3, owner ruling OD-4)
// A drawing set's issue date is the calendar date YYYY-MM-DD in the time zone of the person generating it.
// The page formats it (localIssueDate); the drawings request schema accepts nothing else (isIssueDate).
// Pure: no clock read — the caller passes `now` — and no @react-pdf import.

/** `YYYY-MM-DD`, ASCII digits only, with the year, month and day captured. */
export const ISSUE_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const ISSUE_DATE_PARTS: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit' };

/**
 * The calendar date of `now` in `timeZone` (an IANA name) as `YYYY-MM-DD`. Omit `timeZone` for the
 * runtime's own zone: in the browser, the zone of the person generating the set. Same Intl idiom as
 * crmDatetime (src/lib/frappe-crm/crm-lead-client.ts).
 */
export function localIssueDate(now: Date, timeZone?: string): string {
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  const formatter = new Intl.DateTimeFormat('en-GB', { ...ISSUE_DATE_PARTS, timeZone });
  for (const { type, value } of formatter.formatToParts(now)) {
    parts[type] = value;
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** True when `value` is `YYYY-MM-DD` and names a day that exists (no 2026-02-30, no month 13). */
export function isIssueDate(value: string): boolean {
  const m = ISSUE_DATE_PATTERN.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0-99 to 1900-1999.
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
}
