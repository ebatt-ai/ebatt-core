import { cookies } from "next/headers";

export type UiFlag = "cosmic" | "legacy";
export const COOKIE_NAME = "ui" as const;
export const DEFAULT_FLAG: UiFlag = "cosmic";

export async function readUiFlag(): Promise<UiFlag> {
  try {
    const c = await cookies(); // Next 15.5 — cookies() is async
    const v = c.get(COOKIE_NAME)?.value;
    return v === "cosmic" || v === "legacy" ? v : DEFAULT_FLAG;
  } catch {
    return DEFAULT_FLAG;
  }
}

/**
 * Client-side flag reader. Returns value from document.cookie via regex.
 *
 * MUST NOT be used in render-path logic — use a useEffect pattern instead
 * to avoid hydration mismatches (spec FR-flag-3 / PAL-MCP R17).
 * CSS-driven variations via data-ui on <html> are preferred.
 */
export function readUiFlagClient(): UiFlag {
  if (typeof document === "undefined") return DEFAULT_FLAG;
  const m = document.cookie.match(/(?:^|;\s*)ui=(cosmic|legacy)/);
  return (m?.[1] as UiFlag) ?? DEFAULT_FLAG;
}
