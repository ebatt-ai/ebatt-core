import { describe, it, expect } from "vitest";
import { readApiError } from "@/lib/api/read-error";

function mockRes(body: unknown, status = 500): Response {
  return {
    status,
    json: async () => {
      if (body instanceof Error) throw body;
      return body;
    },
  } as unknown as Response;
}

describe("readApiError", () => {
  it("returns '<field>: <first-message>' when error.details.errors is present", async () => {
    const body = {
      success: false,
      error: {
        type: "validation_error",
        message: "Invalid registration data",
        details: {
          errors: {
            regionsServed: ["Invalid enum value. Expected 'north_america' | ..."],
          },
        },
      },
    };
    const res = mockRes(body, 422);
    expect(await readApiError(res)).toBe(
      "regionsServed: Invalid enum value. Expected 'north_america' | ...",
    );
  });

  it("falls back to error.message when no field errors", async () => {
    const body = {
      success: false,
      error: { type: "rate_limit_exceeded", message: "Too many attempts, try again later." },
    };
    const res = mockRes(body, 429);
    expect(await readApiError(res)).toBe("Too many attempts, try again later.");
  });

  it("returns 'Server error (<status>)' when JSON parsing fails", async () => {
    const res = mockRes(new SyntaxError("Unexpected token"), 500);
    expect(await readApiError(res)).toBe("Server error (500)");
  });

  it("returns 'Server error (<status>)' when body has no envelope", async () => {
    const res = mockRes(null, 502);
    expect(await readApiError(res)).toBe("Server error (502)");
  });
});
