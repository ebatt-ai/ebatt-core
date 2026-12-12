import { describe, it, expect, vi, afterEach } from "vitest";
import { scheduleBackground } from "@/lib/schedule-background";

const CF_CTX = Symbol.for("__cloudflare-context__");
const globals = globalThis as Record<symbol, unknown>;
const EVENT = "test_waituntil_failed";

afterEach(() => {
  delete globals[CF_CTX];
  vi.restoreAllMocks();
});

describe("scheduleBackground (#1388)", () => {
  it("hands ctx.waitUntil one promise that settles even when the work rejects", async () => {
    const waitUntil = vi.fn();
    globals[CF_CTX] = { env: {}, ctx: { waitUntil } };

    scheduleBackground(Promise.reject(new Error("boom")), EVENT);

    expect(waitUntil).toHaveBeenCalledTimes(1);
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined();
  });

  it("passes the work's value through when it resolves", async () => {
    const waitUntil = vi.fn();
    globals[CF_CTX] = { env: {}, ctx: { waitUntil } };

    scheduleBackground(Promise.resolve("done"), EVENT);

    await expect(waitUntil.mock.calls[0][0]).resolves.toBe("done");
  });

  it("runs fire-and-forget, without throwing, when there is no Cloudflare context", async () => {
    expect(() => scheduleBackground(Promise.reject(new Error("boom")), EVENT)).not.toThrow();
    // An unabsorbed rejection would surface as a vitest unhandled-rejection error.
    await new Promise((r) => setTimeout(r, 0));
  });

  it("runs fire-and-forget when the context has env but no ctx", async () => {
    globals[CF_CTX] = { env: { DB: {} } };

    expect(() => scheduleBackground(Promise.reject(new Error("boom")), EVENT)).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });

  it("logs one line with the event and error class when waitUntil throws, and does not throw", () => {
    globals[CF_CTX] = { ctx: { waitUntil: () => { throw new TypeError("context closed"); } } };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => scheduleBackground(Promise.resolve(), EVENT)).not.toThrow();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toStrictEqual({
      event: EVENT,
      code: "TypeError",
    });
  });
});
