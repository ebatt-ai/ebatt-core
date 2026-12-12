/**
 * EBATT-712 Sprint 1 — SPEC §5 cases 1–11, plus the A6 case for a leg id that already starts
 * with `RA-`, for `scripts/lib/probe-kit.ts`. Every case injects a fake `ProbeIo`, so no test can
 * exit the vitest worker; the real-process exit is proven separately by the plan's scratch runs.
 */
import { describe, expect, it } from "vitest";

import {
  createProbe,
  DETAIL_MAX_CHARS,
  PROBE_EXIT_FAILED,
  PROBE_EXIT_OK,
  type ProbeIo,
} from "../../../scripts/lib/probe-kit";

/** SPEC §5 fake: collects every output line and exit code, so the kit never exits for real. */
function fakeIo(): { io: ProbeIo; out: string[]; err: string[]; codes: number[] } {
  const out: string[] = [];
  const err: string[] = [];
  const codes: number[] = [];
  return { io: { out: (l) => out.push(l), err: (l) => err.push(l), exit: (c) => codes.push(c) }, out, err, codes };
}

/** The two-space marker `scripts/ra-floor-guard.sh` counts. */
const MARKER = /(PASS|FAIL)  /;

describe("createProbe", () => {
  it("should exit 0 and print one PASS marker per passing leg (case 1)", () => {
    const { io, out, err, codes } = fakeIo();
    const probe = createProbe("case-1", io);

    probe.check("a", true, "");
    probe.check("b", 2 + 2 === 4, "");
    probe.finish();

    expect(out).toEqual(["PASS  RA-a", "PASS  RA-b", "case-1: all 2 leg(s) passed"]);
    expect(err).toEqual([]);
    expect(codes).toEqual([PROBE_EXIT_OK]);
  });

  it("should exit 1 when one of three legs fails and name it in the summary (case 2)", () => {
    const { io, out, err, codes } = fakeIo();
    const probe = createProbe("case-2", io);

    probe.check("a", true, "");
    probe.check("b", false, "status 500");
    probe.check("c", true, "");
    probe.finish();

    expect(codes).toEqual([PROBE_EXIT_FAILED]);
    expect(out).toContain("FAIL  RA-b — status 500");
    expect(err.join("\n")).toContain("1 of 3 leg(s) failed");
    expect(err.join("\n")).toContain("RA-b");
  });

  it("should exit 1 when no leg was recorded (case 3)", () => {
    const { io, err, codes } = fakeIo();
    createProbe("case-3", io).finish();

    expect(codes).toEqual([PROBE_EXIT_FAILED]);
    expect(err.join("\n")).toContain("no leg was recorded");
  });

  it("should turn a thrown error into a FAIL and still run the next leg (case 4)", async () => {
    const { io, out } = fakeIo();
    const probe = createProbe("case-4", io);

    await probe.leg("x", async () => {
      throw new Error("boom");
    });
    await probe.leg("next", async () => null);
    probe.finish();

    expect(out[0]).toBe("FAIL  RA-x — threw: boom");
    expect(out[1]).toBe("PASS  RA-next");
  });

  it("should record a resolved string as FAIL with that detail and null as PASS (case 5)", async () => {
    const { io, out } = fakeIo();
    const probe = createProbe("case-5", io);

    await probe.leg("soft", async () => "nope");
    await probe.leg("hard", async () => null);
    probe.finish();

    expect(out[0]).toBe("FAIL  RA-soft — nope");
    expect(out[1]).toBe("PASS  RA-hard");
  });

  it("should return the outcome recorded by check() and leg() (case 6)", async () => {
    const { io } = fakeIo();
    const probe = createProbe("case-6", io);

    expect(probe.check("p", true, "")).toBe(true);
    expect(probe.check("f", false, "why")).toBe(false);
    expect(await probe.leg("lp", async () => null)).toBe(true);
    expect(await probe.leg("lf", async () => "no")).toBe(false);
    probe.finish();
  });

  it("should emit only floor-guard markers and summaries without a marker (case 7)", () => {
    const lines: string[] = [];
    for (const pass of [true, false]) {
      const { io, out, err } = fakeIo();
      const probe = createProbe(`case-7-${String(pass)}`, io);
      probe.check("a", pass, "one");
      probe.check("b", true, "two");
      probe.finish();
      lines.push(...out, ...err);
    }

    for (const line of lines) {
      if (line.startsWith("PASS") || line.startsWith("FAIL")) {
        expect(line).toMatch(/^(PASS|FAIL)  RA-/);
      } else {
        expect(line).not.toMatch(MARKER);
      }
    }
  });

  it("should flatten and clip a detail so it carries no marker and stays one line (case 8)", () => {
    const { io, out } = fakeIo();
    const probe = createProbe("case-8", io);

    probe.fail("nl", "one\ntwo  PASS  RA-z");
    probe.fail("long", "x".repeat(DETAIL_MAX_CHARS + 50));
    probe.finish();

    expect(out[0]).toBe("FAIL  RA-nl — one two PASS RA-z");
    expect(out[0]).not.toMatch(/PASS  RA-z/);
    const clipped = out[1].slice("FAIL  RA-long — ".length);
    expect(clipped).toHaveLength(DETAIL_MAX_CHARS + 1);
    expect(clipped.endsWith("…")).toBe(true);
    expect(out[1]).not.toContain("\n");
  });

  it("should record a repeated id as a FAIL so it cannot count twice (case 9)", () => {
    const { io, out, codes } = fakeIo();
    const probe = createProbe("case-9", io);

    probe.pass("a");
    probe.pass("a");
    probe.finish();

    expect(out).toEqual(["PASS  RA-a", "FAIL  RA-a — leg id recorded twice"]);
    expect(codes).toEqual([PROBE_EXIT_FAILED]);
  });

  it("should throw on an invalid leg id without printing a marker (case 10)", () => {
    for (const id of ["", "a b", "-x"]) {
      const { io, out } = fakeIo();
      const probe = createProbe("case-10", io);

      expect(() => probe.pass(id)).toThrow(/invalid leg id/);
      expect(out).toEqual([]);
    }
  });

  it("should throw when a leg is recorded after finish(), and on a second finish() (case 11)", () => {
    const { io } = fakeIo();
    const probe = createProbe("case-11", io);

    probe.pass("a");
    probe.finish();

    expect(() => probe.pass("b")).toThrow(/after finish/);
    expect(() => probe.finish()).toThrow(/finish\(\) called twice/);
  });

  it("should reject a leg id that already starts with RA- (A6)", () => {
    const { io, out } = fakeIo();
    const probe = createProbe("case-a6", io);

    expect(() => probe.pass("RA-703a")).toThrow(/leg id must not start with RA-/);
    expect(out).toEqual([]);
  });
});
