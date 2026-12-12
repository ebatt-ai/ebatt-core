/**
 * One-line failure detail for a §8.A probe response (EBATT-BUGFIX-1578, #1578).
 * Probes that print only a parsed JSON body throw away a non-JSON 5xx page, so a
 * transient preview failure leaves no evidence; this prints the raw text instead.
 * Newlines are collapsed to spaces BEFORE truncation, so each counts as one char.
 *
 * @param status HTTP status code
 * @param text   raw response body (`ProbeResponse.text`)
 * @param max    maximum body characters kept (default 300)
 * @returns `status=<status> body=<first max chars>`; an empty body prints `body=<empty>`
 */
export function responseDetail(status: number, text: string, max = 300): string {
  if (text === "") return `status=${status} body=<empty>`;
  const flat = text.replace(/\r?\n/g, " ");
  return `status=${status} body=${flat.slice(0, max)}`;
}
