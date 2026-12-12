/**
 * EBATT-851 Sprint 2 — the copy email (SPEC §4.5, T7–T10); wording bumped to copy@2 by EBATT-877.
 * The wording, the pure message builder and `deliverInterviewCopy`'s send/persist path. The sender
 * is mocked (it owns the HTTP call and its own tests); the persistence runs against a fake D1 that
 * records the SQL and bound values, so the outcome written for each path is observable.
 */
import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewCopyContent } from "@/lib/interviews/copy-content";
import {
  INTERVIEW_COPY_WORDING, buildInterviewCopyMessage, deliverInterviewCopy,
} from "@/lib/interviews/copy-email";

const hoisted = vi.hoisted(() => ({ sendResendEmail: vi.fn() }));

vi.mock("@/lib/comms/resend", () => ({ sendResendEmail: hoisted.sendResendEmail }));

const RECIPIENT = "invited@example.com";
const RESPONDENT_ID = "irsp-1";
const SECRET_ANSWER = "SECRET-ANSWER-TEXT";

const content: InterviewCopyContent = {
  recipientName: "Pat Example",
  organisationName: "Example Ltd",
  guides: [
    {
      guideId: "A3",
      bankVersion: "A3@1",
      lines: [
        { question: "Which sectors do you serve?", answer: "Solar and storage" },
        { question: "How many staff?", answer: "Prefer not to say" },
      ],
    },
    {
      guideId: "A4",
      bankVersion: "A4@2",
      lines: [
        { question: "Where would the battery go?", answer: SECRET_ANSWER },
        { question: "Anything else?", answer: "No answer recorded" },
      ],
    },
  ],
  fileNames: ["roof-plan.pdf"],
  noticeSections: [
    { heading: "Who is asking.", body: "eBatt Limited, a New Zealand company." },
    { heading: "What we keep.", body: "Your answers and any file you upload." },
  ],
  completedAt: "2026-03-05 10:00:00",
};

interface BoundCall { sql: string; values: unknown[] }

/** A fake D1: `prepare`/`bind` record the statement and values; `all` returns one changed row. */
function fakeDb(): { db: D1Database; calls: BoundCall[] } {
  const calls: BoundCall[] = [];
  const db = {
    prepare(sql: string) {
      const statement = {
        bind(...values: unknown[]) {
          calls.push({ sql, values });
          return statement;
        },
        async all() {
          return { results: [{ id: "ires-1" }], success: true, meta: {} };
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  return { db, calls };
}

const sender = { apiKey: "test-key", apiBase: "http://127.0.0.1:4010", fromEmail: "eBatt.ai <reports@ebatt.ai>" };

let consoleError: MockInstance;

beforeEach(() => {
  hoisted.sendResendEmail.mockReset();
  hoisted.sendResendEmail.mockResolvedValue(true);
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("EBATT-851 Sprint 2 — copy@2 wording and message (T7, T8, T8b)", () => {
  it("T7: pins the copy@2 version, the subject and the closing hello@ebatt.ai sentence", () => {
    expect(INTERVIEW_COPY_WORDING.version).toBe("copy@2");
    const message = buildInterviewCopyMessage(content);
    expect(message.subject).toBe("Your eBatt Limited interview: a copy of your answers");
    expect(message.text).toContain(
      "If you did not take part in this interview, or you have any questions about this email, "
        + "write to hello@ebatt.ai.",
    );
    expect(message.text.startsWith("Hello Pat Example,")).toBe(true);
  });

  it("T8: labels several guides Part 1 and Part 2 and prints no internal code", () => {
    const message = buildInterviewCopyMessage(content);
    expect(message.text).toContain("Part 1");
    expect(message.text).toContain("Part 2");
    expect(message.text.indexOf("Part 1")).toBeLessThan(message.text.indexOf("Part 2"));
    expect(message.text).not.toContain("A3@1");
    expect(message.text).not.toContain("A4@2");
    expect(message.text).not.toContain("(A3");
    expect(message.text).not.toContain("(A4");
    for (const guide of content.guides) {
      for (const line of guide.lines) {
        expect(message.text).toContain(`Q: ${line.question}\nA: ${line.answer}`);
      }
    }
    expect(message.text).toContain("Files you uploaded: roof-plan.pdf.");
    expect(message.text).toContain("The consent notice you accepted:");
    for (const section of content.noticeSections!) {
      expect(message.text).toContain(`${section.heading} ${section.body}`);
    }
    expect(message.html).toContain("<p>");
    expect(message.html).toContain("<p>Part 1</p>");
    expect(message.html).toContain("<p>Part 2</p>");
    expect(message.html).not.toContain("A4 (A4@2)");
  });

  it("T8b: prints no heading at all when the submission has one guide", () => {
    const message = buildInterviewCopyMessage({ ...content, guides: [content.guides[0]] });
    expect(message.text).not.toContain("Part 1");
    expect(message.text).not.toContain("A3@1");
    expect(message.text).not.toContain("(A3");
    expect(message.text).toContain(`Q: ${content.guides[0].lines[0].question}`);
    expect(message.html).not.toContain("<p>Part 1</p>");
    expect(message.text.startsWith("Hello Pat Example,")).toBe(true);
    expect(message.text).toContain("Files you uploaded: roof-plan.pdf.");
    expect(message.text).toContain("The consent notice you accepted:");
    expect(message.text).toContain(
      "If you did not take part in this interview, or you have any questions about this email, "
        + "write to hello@ebatt.ai.",
    );
  });
});

describe("EBATT-851 Sprint 2 — deliverInterviewCopy (T9, T10)", () => {
  it("T9: sends once with the per-respondent idempotency key and the invitation address", async () => {
    const { db } = fakeDb();
    const status = await deliverInterviewCopy(db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content }, sender);

    expect(status).toBe("sent");
    expect(hoisted.sendResendEmail).toHaveBeenCalledTimes(1);
    expect(hoisted.sendResendEmail).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: "test-key",
      apiBase: "http://127.0.0.1:4010",
      from: "eBatt.ai <reports@ebatt.ai>",
      to: RECIPIENT,
      subject: "Your eBatt Limited interview: a copy of your answers",
      idempotencyKey: `interview-copy/${RESPONDENT_ID}`,
    }));
  });

  it("T9: persists 'sent' with the address on every completed response", async () => {
    const { db, calls } = fakeDb();
    await deliverInterviewCopy(db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content }, sender);

    expect(calls).toHaveLength(1);
    expect(calls[0].values).toEqual(["sent", RECIPIENT, RESPONDENT_ID]);
    expect(calls[0].sql).toContain("UPDATE interview_responses");
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("T10: a rejected send returns 'failed', never throws, and persists 'failed'", async () => {
    hoisted.sendResendEmail.mockRejectedValueOnce(new Error("network down"));
    const { db, calls } = fakeDb();

    const status = await deliverInterviewCopy(db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content }, sender);

    expect(status).toBe("failed");
    expect(calls[0].values).toEqual(["failed", RECIPIENT, RESPONDENT_ID]);
  });

  it("T10: a not-accepted send returns 'failed', never throws, and persists 'failed'", async () => {
    hoisted.sendResendEmail.mockResolvedValueOnce(false);
    const { db, calls } = fakeDb();

    const status = await deliverInterviewCopy(db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content }, sender);

    expect(status).toBe("failed");
    expect(calls[0].values).toEqual(["failed", RECIPIENT, RESPONDENT_ID]);
  });

  it("T10: an empty API key fails closed and never throws", async () => {
    hoisted.sendResendEmail.mockResolvedValueOnce(false);
    const { db } = fakeDb();

    const status = await deliverInterviewCopy(
      db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content },
      { apiKey: undefined, fromEmail: sender.fromEmail },
    );

    expect(status).toBe("failed");
    expect(hoisted.sendResendEmail).toHaveBeenCalledWith(expect.objectContaining({ apiKey: "" }));
  });

  it("T10: the failure log carries the respondent id only, never the address or answer text", async () => {
    hoisted.sendResendEmail.mockRejectedValueOnce(new Error("network down"));
    const { db } = fakeDb();

    await deliverInterviewCopy(db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content }, sender);

    const logged = consoleError.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("interview_copy_email_failed");
    expect(logged).toContain(RESPONDENT_ID);
    expect(logged).not.toContain(RECIPIENT);
    expect(logged).not.toContain(SECRET_ANSWER);
  });

  it("T10: a persistence failure after a successful send does not throw or become 'failed'", async () => {
    const db = {
      prepare: () => ({ bind: () => ({ all: async () => { throw new Error("db down"); } }) }),
    } as unknown as D1Database;

    const status = await deliverInterviewCopy(db, { respondentId: RESPONDENT_ID, to: RECIPIENT, content }, sender);

    expect(status).toBe("sent");
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("interview_copy_persist_failed"));
  });
});
