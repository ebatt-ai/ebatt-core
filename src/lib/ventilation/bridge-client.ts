/**
 * Client-safe caller for the IEEE 485 → H2 ventilation bridge.
 *
 * POSTs the `bridge` shape to `POST /api/v1/ventilation/design` and normalises
 * the response envelope into a discriminated union. Safe for the client bundle:
 * `BridgeData` is imported type-only (erased at compile time under
 * `isolatedModules`), so the `server-only` guard in `ieee485-bridge.ts` never
 * enters the client runtime graph.
 */
import type { VentilationDesignResult } from "@/lib/ventilation/types";
// type-only — no runtime import of the server-only bridge module
import type { BridgeData } from "@/lib/ventilation/ieee485-bridge";

/** Room parameters the bridge needs, matching the route's inline Zod schema. */
export interface IEEE485VentRoomParams {
  roomLength: number;
  roomWidth: number;
  roomHeight: number;
  heightDifference?: number;
  temperatureCelsius: number;
  altitudeMeters: number;
  chargingMethod: "Float" | "Boost";
}

/** Input to `deriveVentilationFromIEEE485`. */
export interface DeriveVentilationInput {
  ieee485Result: { cellsInSeries: number; requiredCellCapacity: number };
  roomParams: IEEE485VentRoomParams;
  batteryType: string; // "vrla" | "vla" | "nicad" | "lithium"
}

/** Normalised result of a derive call — discriminated on `ok`. */
export type DeriveVentilationResult =
  | { ok: true; result: VentilationDesignResult; bridgeData: BridgeData }
  | {
      ok: false;
      reason: "no_hydrogen" | "unauthenticated" | "rate_limited" | "error";
      message: string;
    };

const FALLBACK_MESSAGE: Record<
  "no_hydrogen" | "unauthenticated" | "rate_limited" | "error",
  string
> = {
  no_hydrogen: "This chemistry does not produce hydrogen.",
  unauthenticated: "Please log in to derive a ventilation design.",
  rate_limited: "Rate limit exceeded — please try again shortly.",
  error: "Could not derive a ventilation design. Please try again.",
};

/** Extract the server-provided human message from an error envelope, if present. */
function messageFrom(
  json: unknown,
  reason: keyof typeof FALLBACK_MESSAGE,
): string {
  const err = (json as { error?: { message?: unknown } } | null)?.error;
  return typeof err?.message === "string" && err.message.length > 0
    ? err.message
    : FALLBACK_MESSAGE[reason];
}

/**
 * POST `{ bridge: input }` to `/api/v1/ventilation/design` and normalise the
 * envelope. Maps HTTP 400 → `no_hydrogen`, 401 → `unauthenticated`,
 * 429 → `rate_limited`, any other non-2xx or malformed 2xx → `error`.
 */
export async function deriveVentilationFromIEEE485(
  input: DeriveVentilationInput,
): Promise<DeriveVentilationResult> {
  let res: Response;
  try {
    res = await fetch("/api/v1/ventilation/design", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bridge: input }),
    });
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : FALLBACK_MESSAGE.error;
    return { ok: false, reason: "error", message };
  }

  if (!res.ok) {
    const reason: "no_hydrogen" | "unauthenticated" | "rate_limited" | "error" =
      res.status === 400
        ? "no_hydrogen"
        : res.status === 401
          ? "unauthenticated"
          : res.status === 429
            ? "rate_limited"
            : "error";
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { ok: false, reason, message: messageFrom(json, reason) };
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (cause) {
    const message =
      cause instanceof Error ? cause.message : FALLBACK_MESSAGE.error;
    return { ok: false, reason: "error", message };
  }

  const envelope = json as
    | { success?: boolean; result?: Record<string, unknown> }
    | null;
  if (!envelope?.success || !envelope.result) {
    return { ok: false, reason: "error", message: FALLBACK_MESSAGE.error };
  }

  const { bridgeData, ...result } = envelope.result as {
    bridgeData: BridgeData;
  } & Record<string, unknown>;

  return {
    ok: true,
    result: result as unknown as VentilationDesignResult,
    bridgeData,
  };
}
