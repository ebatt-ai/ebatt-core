/**
 * EBATT-915: the letter authorise route's generic accept mapper answers the absent-layer
 * refusal with HTTP 501 and the shipped envelope.
 */
import { describe, expect, it } from "vitest";
import {
  COMMERCIAL_LAYER_MESSAGE,
  genericAcceptError,
} from "@/lib/quotes/letter-authorise-responses";

const EXACT_MESSAGE =
  "Quote acceptance requires the commercial layer, which is not included in this build.";

describe("genericAcceptError — commercial_layer_required", () => {
  it("should answer 501 with the exact envelope and details code", async () => {
    const res = genericAcceptError("commercial_layer_required", "req-1");

    expect(res.status).toBe(501);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe(EXACT_MESSAGE);
    expect(body.error.details.code).toBe("commercial_layer_required");
    expect(body.metadata.requestId).toBe("req-1");
  });

  it("should export the message the mapper uses", () => {
    expect(COMMERCIAL_LAYER_MESSAGE).toBe(EXACT_MESSAGE);
  });
});
