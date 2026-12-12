/**
 * EBATT-721 Sprint 1 cases 1-3 (SPEC §4.1, §5 S1; plan §4): the shared review-route helpers.
 * readReviewBody answers 400 invalid_body with issue paths only — never the submitted values — for a
 * non-JSON body and for a body the strict schema rejects; reviewRefusal carries its code and extras
 * under error.details; reviewRouteFailure logs exactly `{ event, requestId, errorName }` and answers
 * 500, so a throwing fixture whose message holds an address or answer text cannot reach the log (A8).
 *
 * Fixtures are synthetic (`ra721-*`, A1).
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { z } from "zod";
import { readReviewBody, reviewRefusal, reviewRouteFailure } from "@/lib/interviews/review-route";

const URL_UNDER_TEST = "https://ebatt.ai/api/v1/admin/interviews/responses/iex-1/review";

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

const putRequest = (body: string): NextRequest => new NextRequest(URL_UNDER_TEST, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body,
});

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;

let consoleError: MockInstance;

afterEach(() => {
  consoleError?.mockRestore();
});

describe("review-route (EBATT-721 Sprint 1)", () => {
  it("case 1: readReviewBody refuses a non-JSON body and a schema failure without echoing values", async () => {
    const schema = z.object({ a: z.string().max(3) }).strict();

    const notJson = await readReviewBody(putRequest("{not json"), schema, "rid-1");
    expect(notJson).toBeInstanceOf(Response);
    const notJsonBody = await errorBody(notJson as Response);
    expect((notJson as Response).status).toBe(400);
    expect(notJsonBody.error.details?.code).toBe("invalid_body");

    const tooLong = await readReviewBody(
      putRequest(JSON.stringify({ a: "ra721-secret-value" })), schema, "rid-2",
    );
    expect((tooLong as Response).status).toBe(400);
    const tooLongBody = await errorBody(tooLong as Response);
    expect(tooLongBody.error.details).toEqual({ code: "invalid_body", fields: ["a"] });
    const serialised = JSON.stringify(tooLongBody);
    expect(serialised).not.toContain("ra721-secret-value");

    // zod's unrecognized_keys issue carries an empty path, so only the status is asserted here.
    const unknownKey = await readReviewBody(
      putRequest(JSON.stringify({ a: "ok", zzz: 1 })), schema, "rid-3",
    );
    expect((unknownKey as Response).status).toBe(400);
    expect((await errorBody(unknownKey as Response)).error.details?.code).toBe("invalid_body");
  });

  it("case 1b: readReviewBody returns the parsed body, typed by the schema", async () => {
    const schema = z.object({ a: z.string().max(3) }).strict();

    const ok = await readReviewBody(putRequest(JSON.stringify({ a: "ok" })), schema, "rid-1b");

    expect(ok).not.toBeInstanceOf(Response);
    expect(ok).toEqual({ a: "ok" });
    if (ok instanceof Response) throw new Error("expected a parsed body");
    const a: string = ok.a;
    expect(a).toBe("ok");
  });

  it("case 2: reviewRefusal puts the code and extra keys under error.details with the given status", async () => {
    const response = reviewRefusal(
      "rid-4", 404, "response_not_found", "Response not found", { goalHypotheses: ["H5"] },
    );

    expect(response.status).toBe(404);
    const body = await errorBody(response);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.details).toEqual({ code: "response_not_found", goalHypotheses: ["H5"] });
  });

  it("A8: reviewRouteFailure answers 500 and logs only event, requestId and errorName", async () => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = reviewRouteFailure(
      "ra721_event", "rid-5", new Error("ra721 fixture a@e2e.invalid answer text"),
    );

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(parsed.event).toBe("ra721_event");
    expect(parsed.errorName).toBe("Error");
    expect(parsed.requestId).toBe("rid-5");
    expect(line).not.toContain("@");
    expect(line).not.toContain("answer text");
  });
});
