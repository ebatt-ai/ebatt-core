export const SYNTHETIC_HEADER = "x-ebatt-synthetic";
export const SYNTHETIC_USER_AGENT_PREFIX = "ebatt-ra-";

/**
 * True when the request carries `x-ebatt-synthetic: 1` or a user agent that starts
 * `ebatt-ra-` (the marker 62 probe scripts already send). Pure: takes only a header
 * reader, so a unit test needs no Request.
 */
export function isSyntheticRequest(headers: Pick<Headers, "get">): boolean {
  const marker = headers.get(SYNTHETIC_HEADER)?.trim();
  if (marker === "1") return true;
  const ua = headers.get("user-agent")?.trim().toLowerCase() ?? "";
  return ua.startsWith(SYNTHETIC_USER_AGENT_PREFIX);
}
