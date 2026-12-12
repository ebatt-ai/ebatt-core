/**
 * Contact-detail detection for the RFQ form (EBATT-873, P02).
 * A warning, never a block: a missed detection is accepted and a false positive is harmless.
 * Uploaded files are outside this function; the UI says so.
 */
export type ContactDetailKind = "email" | "phone";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
const PHONE_CANDIDATES: readonly RegExp[] = [
  /\+[0-9][0-9 ().-]{5,}[0-9]/g, // +64 21 123 4567
  /\(?\b[0-9]{2,4}\)?[ .-][0-9]{3,4}[ .-][0-9]{2,4}(?:[ .-][0-9]{2,4})?\b/g, // 021 123 4567, (04) 555 1234
  /\b[0-9]{3}[-.][0-9]{4}\b/g, // 555-1234
  /\b0[0-9]{9,10}\b/g, // 0211234567
];
const MIN_PHONE_DIGITS = 7;

function digitCount(value: string): number {
  let count = 0;
  for (const char of value) {
    if (char >= "0" && char <= "9") count += 1;
  }
  return count;
}

export function findContactDetail(text: string | null | undefined): ContactDetailKind | null {
  if (!text) return null;
  if (EMAIL.test(text)) return "email";
  for (const pattern of PHONE_CANDIDATES) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (digitCount(match[0]) >= MIN_PHONE_DIGITS) return "phone";
    }
  }
  return null;
}
