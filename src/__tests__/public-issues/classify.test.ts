/**
 * EBATT-921 Sprint 3 — the pure classifier and the render gate (SPEC §4.7). Covers Sprint 3 tests
 * 1–12 plus the operator amendments: the classifier half of A3 (`phone`/`ipv6` hold an in-app
 * title), A4 (a body with the widget footer is in-app even without the label) and A5 (extra
 * security keywords). Guard 1 is the higher authority: an operator `show` never lifts
 * `held_security` or `hidden_spam`.
 *
 * Every `titleRedaction` fixture is built by the real `redact()` because `Redaction.text` is the
 * branded `RedactedText`. All fixture values are invented.
 */
import { describe, expect, it } from "vitest";
import {
  classifyIssue,
  isPubliclyVisible,
  type ClassifyInput,
} from "@/lib/public-issues/classify";
import { redact, type Redaction } from "@/lib/public-issues/redact";

const NO_TERMS: readonly string[] = [];

interface CaseOptions {
  labels?: readonly string[];
  state?: "open" | "closed";
  stateReason?: "completed" | "not_planned" | "reopened" | null;
  openedAt?: string;
  title?: string;
  body?: string | null;
  titleRedaction?: Redaction;
  source?: { notice_live_at: string | null; backlog_released: number };
  abuseTerms?: readonly string[];
}

/** A `ClassifyInput` with sensible defaults; each case overrides only what it tests. */
function makeInput(options: CaseOptions = {}): ClassifyInput {
  const title = options.title ?? "Improve export options";
  return {
    labels: options.labels ?? [],
    state: options.state ?? "open",
    stateReason: options.stateReason ?? null,
    openedAt: options.openedAt ?? "2026-01-10T00:00:00Z",
    title,
    body: options.body ?? null,
    titleRedaction:
      options.titleRedaction ??
      redact({ text: title, terms: NO_TERMS, sourcePrefix: "E" }),
    source: options.source ?? { notice_live_at: null, backlog_released: 1 },
    abuseTerms: options.abuseTerms ?? [],
  };
}

describe("EBATT-921 classifier — real shapes", () => {
  it("1: an in-app suggestion with no status is a request, not yet reviewed and shown", () => {
    const result = classifyIssue(
      makeInput({
        labels: ["type:suggestion", "source:in-app"],
        source: { notice_live_at: "2026-01-01T00:00:00Z", backlog_released: 0 },
        openedAt: "2026-02-01T00:00:00Z",
      }),
    );
    expect(result).toEqual({
      kind: "request",
      origin: "in-app",
      area: null,
      state: "Not yet reviewed",
      visibility: "shown",
      detailAllowed: true,
    });
  });

  it("2: a bug in verify with a security keyword in the body is held", () => {
    const result = classifyIssue(
      makeInput({
        labels: ["type:bug", "status:verify"],
        body: "The export endpoint returned a token in the response.",
      }),
    );
    expect(result.kind).toBe("fault");
    expect(result.state).toBe("Fixed, being checked");
    expect(result.visibility).toBe("held_security");
  });

  it("3: an in-app issue with no status label is not yet reviewed", () => {
    const result = classifyIssue(makeInput({ labels: ["source:in-app"] }));
    expect(result.origin).toBe("in-app");
    expect(result.state).toBe("Not yet reviewed");
  });

  it("4: guard 3 keeps in-app detail only when the notice was live at open", () => {
    const notice = "2026-02-01T00:00:00Z";
    const before = makeInput({
      labels: ["source:in-app"],
      openedAt: "2026-01-01T00:00:00Z",
      source: { notice_live_at: notice, backlog_released: 1 },
    });
    const atNotice = makeInput({
      labels: ["source:in-app"],
      openedAt: notice,
      source: { notice_live_at: notice, backlog_released: 1 },
    });
    const noNotice = makeInput({
      labels: ["source:in-app"],
      source: { notice_live_at: null, backlog_released: 1 },
    });
    const internal = makeInput({ source: { notice_live_at: null, backlog_released: 1 } });
    expect(classifyIssue(before).detailAllowed).toBe(false);
    expect(classifyIssue(atNotice).detailAllowed).toBe(true);
    expect(classifyIssue(noNotice).detailAllowed).toBe(false);
    expect(classifyIssue(internal).detailAllowed).toBe(true);
  });

  it("5: a spam label hides the row while open and while closed", () => {
    expect(classifyIssue(makeInput({ labels: ["status:spam"] })).visibility).toBe("hidden_spam");
    const closed = makeInput({
      labels: ["status:spam"],
      state: "closed",
      stateReason: "completed",
    });
    expect(classifyIssue(closed).visibility).toBe("hidden_spam");
  });

  it("6: guard 1 lifts a security hold only on a completed close", () => {
    const open = makeInput({ labels: ["security"] });
    const completed = makeInput({ labels: ["security"], state: "closed", stateReason: "completed" });
    const notPlanned = makeInput({
      labels: ["security"],
      state: "closed",
      stateReason: "not_planned",
    });
    const nullReason = makeInput({ labels: ["security"], state: "closed", stateReason: null });
    expect(classifyIssue(open).visibility).toBe("held_security");
    expect(classifyIssue(completed)).toMatchObject({ visibility: "shown", state: "Done" });
    expect(classifyIssue(notPlanned).visibility).toBe("held_security");
    expect(classifyIssue(nullReason).visibility).toBe("held_security");
  });

  it("7: abuse terms and contact hits hold an in-app title, not an internal one", () => {
    const abuse = makeInput({
      labels: ["source:in-app"],
      title: "Acme Widget fails on restart",
      abuseTerms: ["acme widget"],
    });
    expect(classifyIssue(abuse).visibility).toBe("held_filter");
    const email = makeInput({ labels: ["source:in-app"], title: "Contact jane.doe@example.test" });
    expect(classifyIssue(email).visibility).toBe("held_filter");
    const internal = makeInput({
      title: "Contact jane.doe@example.test",
      source: { notice_live_at: null, backlog_released: 1 },
    });
    expect(classifyIssue(internal).visibility).toBe("shown");
  });

  it("8: an open internal row is held until the backlog is released", () => {
    const held = makeInput({ source: { notice_live_at: null, backlog_released: 0 } });
    const released = makeInput({ source: { notice_live_at: null, backlog_released: 1 } });
    const closed = makeInput({
      state: "closed",
      stateReason: "completed",
      source: { notice_live_at: null, backlog_released: 0 },
    });
    expect(classifyIssue(held).visibility).toBe("held_backlog");
    expect(classifyIssue(released).visibility).toBe("shown");
    expect(classifyIssue(closed).visibility).toBe("shown");
  });
});

describe("EBATT-921 classifier — state, area and kind tables", () => {
  const STATES: { labels: string[]; state: ClassifyInput["state"]; reason: ClassifyInput["stateReason"]; expected: string }[] = [
    { labels: ["status:needs-info"], state: "open", reason: null, expected: "Needs more detail" },
    { labels: ["needs-reproduction"], state: "open", reason: null, expected: "Needs more detail" },
    { labels: ["status:approved"], state: "open", reason: null, expected: "Accepted" },
    { labels: ["status:needs-spec"], state: "open", reason: null, expected: "Accepted" },
    { labels: ["status:in-progress"], state: "open", reason: null, expected: "In progress" },
    { labels: ["status:verify"], state: "open", reason: null, expected: "Fixed, being checked" },
    { labels: ["status:wontfix"], state: "open", reason: null, expected: "Declined" },
    { labels: ["invalid"], state: "open", reason: null, expected: "Declined" },
    { labels: [], state: "closed", reason: "not_planned", expected: "Declined" },
    { labels: ["duplicate"], state: "closed", reason: "completed", expected: "Duplicate" },
    { labels: [], state: "closed", reason: "completed", expected: "Done" },
    { labels: [], state: "open", reason: null, expected: "Logged" },
  ];

  it.each(STATES)("9: $labels → $expected", ({ labels, state, reason, expected }) => {
    expect(classifyIssue(makeInput({ labels, state, stateReason: reason })).state).toBe(expected);
  });

  it("10: area is the first category label in sorted order, prefix removed", () => {
    expect(classifyIssue(makeInput({ labels: ["category:zeta", "category:alpha"] })).area).toBe(
      "alpha",
    );
    expect(classifyIssue(makeInput({ labels: ["type:bug"] })).area).toBeNull();
  });

  const KINDS: { labels: string[]; expected: string }[] = [
    { labels: ["type:bug"], expected: "fault" },
    { labels: ["bug"], expected: "fault" },
    { labels: ["type:suggestion"], expected: "request" },
    { labels: ["suggestion"], expected: "request" },
    { labels: ["enhancement"], expected: "request" },
    { labels: ["feature"], expected: "request" },
    { labels: [], expected: "task" },
  ];

  it.each(KINDS)("12: $labels → $expected", ({ labels, expected }) => {
    expect(classifyIssue(makeInput({ labels })).kind).toBe(expected);
  });
});

describe("EBATT-921 render gate — isPubliclyVisible", () => {
  it("11: show lifts filter and backlog, never security or spam", () => {
    expect(isPubliclyVisible("shown", null)).toBe(true);
    expect(isPubliclyVisible("shown", "hide")).toBe(false);
    expect(isPubliclyVisible("held_filter", "show")).toBe(true);
    expect(isPubliclyVisible("held_backlog", "show")).toBe(true);
    expect(isPubliclyVisible("held_security", "show")).toBe(false);
    expect(isPubliclyVisible("hidden_spam", "show")).toBe(false);
    expect(isPubliclyVisible("hidden_spam", null)).toBe(false);
  });
});

describe("EBATT-921 classifier — operator amendments", () => {
  it("13 (A4): the widget footer marks a body in-app without the label", () => {
    const footer = makeInput({
      body: "The export button does nothing.\n\n*Submitted via in-app feedback widget*",
    });
    expect(classifyIssue(footer)).toMatchObject({
      origin: "in-app",
      state: "Not yet reviewed",
    });
    const plain = makeInput({ labels: ["type:bug"], body: "The export button does nothing." });
    expect(classifyIssue(plain).origin).toBe("internal");
  });

  const CONTACT_TITLES = ["+64 21 555 1234", "(09) 555-1234", "2001:db8::1"];
  const CLEAN_TITLES = ["IEEE 485-2020", "EN 50272-2", "2026-12-08"];

  it.each(CONTACT_TITLES)("14 (A3): an in-app title with %s is held", (title) => {
    expect(classifyIssue(makeInput({ labels: ["source:in-app"], title })).visibility).toBe(
      "held_filter",
    );
  });

  it.each(CLEAN_TITLES)("14 (A3): an in-app title with %s is not held", (title) => {
    expect(classifyIssue(makeInput({ labels: ["source:in-app"], title })).visibility).toBe("shown");
  });

  const KEYWORDS = ["credential", "unauthorised", "IDOR", "vulnerable", "exploit"];

  it.each(KEYWORDS)("15 (A5): %s in the body holds an open issue", (keyword) => {
    const open = makeInput({ body: `Reported problem: ${keyword} in the export flow.` });
    expect(classifyIssue(open).visibility).toBe("held_security");
    const completed = makeInput({
      body: `Reported problem: ${keyword} in the export flow.`,
      state: "closed",
      stateReason: "completed",
    });
    expect(classifyIssue(completed).visibility).toBe("shown");
  });
});
