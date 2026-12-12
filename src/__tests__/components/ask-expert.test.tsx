// @vitest-environment jsdom
/**
 * Component tests for the EBATT-225 Sprint 4 Expert Support Surface UI:
 *   - AskAnExpertCard (READY / PENDING / ANSWERED states)
 *   - AskAnExpertModal (length validation, success-close, insufficient credits)
 *   - ExpertQueueClient (on-mount fetch + render)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

// EBATT-283 S5: stub the cal.com embed so jsdom doesn't inject the real script.
vi.mock("@calcom/embed-react", () => ({
  default: ({ calLink }: { calLink?: string }) =>
    React.createElement("div", {
      "data-testid": "cal-embed",
      "data-callink": calLink,
    }),
}));

// EBATT-283 S6: mock the reply hook so ExpertReplyClient renders without
// pulling in the client-side PDF compiler chain (@react-pdf) in jsdom.
vi.mock("@/hooks/useSubmitExpertReply", () => ({
  useSubmitExpertReply: () => ({
    submitReply: vi.fn(),
    submitting: false,
    error: null,
  }),
}));

import AskAnExpertCard from "@/components/expert/AskAnExpertCard";
import AskAnExpertModal from "@/components/expert/AskAnExpertModal";
import ExpertQueueClient from "@/app/expert-queue/ExpertQueueClient";
import ExpertReplyClient from "@/app/expert-queue/[id]/ExpertReplyClient";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("AskAnExpertCard (EBATT-225 Sprint 4)", () => {
  it("READY: renders 'Ask an expert' + Request review button when no existing request", () => {
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={null}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /ask an expert/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /request review/i }),
    ).toBeInTheDocument();
  });

  it("PENDING: shows 'Pending review' + 'Submitted 2h ago' + Cancel button", () => {
    const submittedAt = Math.floor(Date.now() / 1000) - 7200;
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={{
          id: "er_1",
          status: "pending",
          submittedAt,
          docRegisterId: null,
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /pending review/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/submitted 2h ago/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^cancel$/i }),
    ).toBeInTheDocument();
  });

  it("ANSWERED: shows 'Reply received' + View advice button", () => {
    const submittedAt = Math.floor(Date.now() / 1000) - 3600;
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={{
          id: "er_2",
          status: "answered",
          submittedAt,
          docRegisterId: "doc-1",
        }}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /reply received/i }),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /view advice/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "/projects/proj-1#documents");
  });
});

describe("AskAnExpertCard — cal.com booking display (EBATT-283 S6)", () => {
  it("renders the booking line when existingRequest.scheduledAt is present", () => {
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={{
          id: "er_b",
          status: "in-progress",
          submittedAt: Math.floor(Date.now() / 1000) - 3600,
          docRegisterId: null,
          scheduledAt: 1_700_000_000,
          bookingStatus: "booked",
        }}
      />,
    );
    const booking = screen.getByTestId("expert-booking");
    expect(booking).toBeInTheDocument();
    expect(booking).toHaveTextContent(/call booked/i);
  });

  it("renders the rescheduled label when bookingStatus is 'rescheduled'", () => {
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={{
          id: "er_r",
          status: "in-progress",
          submittedAt: Math.floor(Date.now() / 1000) - 3600,
          docRegisterId: null,
          scheduledAt: 1_700_000_000,
          bookingStatus: "rescheduled",
        }}
      />,
    );
    expect(screen.getByTestId("expert-booking")).toHaveTextContent(
      /call rescheduled/i,
    );
  });

  it("omits the booking line when no booking is present", () => {
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={{
          id: "er_n",
          status: "pending",
          submittedAt: Math.floor(Date.now() / 1000) - 3600,
          docRegisterId: null,
        }}
      />,
    );
    expect(screen.queryByTestId("expert-booking")).toBeNull();
  });
});

describe("ExpertReplyClient — booking display (EBATT-283 S6)", () => {
  function mockQueueWith(requestOverrides: Record<string, unknown>) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          result: {
            pending: [],
            inProgressByMe: [
              {
                request: {
                  id: "er_q",
                  status: "in-progress",
                  submitted_at: Math.floor(Date.now() / 1000) - 1800,
                  claimed_at: Math.floor(Date.now() / 1000) - 900,
                  question_body: "the question body",
                  calcom_booking_uid: null,
                  scheduled_at: null,
                  booking_status: null,
                  ...requestOverrides,
                },
                project: {
                  projectId: "p1",
                  projectName: "P1",
                  projectCode: "P-1",
                  stage: 9,
                },
                questionExcerpt: "the question body",
              },
            ],
          },
        }),
      }),
    );
  }

  it("renders booking_status + scheduled_at on the request detail when set", async () => {
    mockQueueWith({
      calcom_booking_uid: "cal_1",
      scheduled_at: 1_700_000_000,
      booking_status: "booked",
    });
    render(
      <ExpertReplyClient
        requestId="er_q"
        expert={{ name: "Jane PE", role: "expert" }}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("queue-booking")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("queue-booking")).toHaveTextContent(/booked/i);
  });

  it("omits the booking line when booking_status is null", async () => {
    mockQueueWith({});
    render(
      <ExpertReplyClient
        requestId="er_q"
        expert={{ name: "Jane PE", role: "expert" }}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/the question body/i)).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("queue-booking")).toBeNull();
  });
});

describe("AskAnExpertModal (EBATT-225 Sprint 4)", () => {
  it("validates question length: 30 chars rejected, 60 chars submits", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        result: { expertRequestId: "er_x", creditsRemaining: 5 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSubmitted = vi.fn();
    const onClose = vi.fn();
    render(
      <AskAnExpertModal
        open
        onClose={onClose}
        projectId="proj-1"
        creditsRemaining={10}
        onSubmitted={onSubmitted}
      />,
    );
    const textarea = screen.getByLabelText(
      /your question for the expert/i,
    ) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "x".repeat(30) } });
    fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
    expect(
      screen.getByText(/question must be 50.*1500 characters/i),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(textarea, { target: { value: "y".repeat(60) } });
    fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const call = fetchMock.mock.calls[0];
    expect(call[0]).toBe("/api/v1/expert-requests");
    expect(call[1].method).toBe("POST");
    const body = JSON.parse(call[1].body as string);
    expect(body.questionBody).toBe("y".repeat(60));
    expect(body.projectId).toBe("proj-1");
  });

  it("closes on successful submit and calls onSubmitted with the new id", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        result: { expertRequestId: "er_1", creditsRemaining: 7 },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onSubmitted = vi.fn();
    const onClose = vi.fn();
    render(
      <AskAnExpertModal
        open
        onClose={onClose}
        projectId="proj-1"
        creditsRemaining={10}
        onSubmitted={onSubmitted}
      />,
    );
    const textarea = screen.getByLabelText(
      /your question for the expert/i,
    ) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "z".repeat(60) } });
    fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith("er_1"));
    expect(onClose).toHaveBeenCalled();
  });

  it("disables Submit + shows Insufficient credits when balance < 5", () => {
    render(
      <AskAnExpertModal
        open
        onClose={vi.fn()}
        projectId="proj-1"
        creditsRemaining={2}
      />,
    );
    expect(screen.getByText(/insufficient credits/i)).toBeInTheDocument();
    const submitBtn = screen.getByRole("button", { name: /^submit/i });
    expect(submitBtn).toBeDisabled();
  });

  it("seeds the textarea from initialQuestion and Submit is enabled (#159)", () => {
    const initialQuestion =
      "prefilled IEEE 485 sizing review request that exceeds fifty chars total";
    render(
      <AskAnExpertModal
        open
        onClose={vi.fn()}
        projectId="proj-1"
        creditsRemaining={10}
        initialQuestion={initialQuestion}
      />,
    );
    const textarea = screen.getByLabelText(
      /your question for the expert/i,
    ) as HTMLTextAreaElement;
    expect(textarea.value).toBe(initialQuestion);
    const submitBtn = screen.getByRole("button", { name: /^submit/i });
    expect(submitBtn).not.toBeDisabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("AskAnExpertModal — credit gate fail-open (#357)", () => {
  // Regression for EBATT-BUGFIX-357: an unknown/error SSR balance was coerced to 0
  // upstream, so the modal false-fired the "Insufficient credits" gate (0 < 5) and
  // disabled Submit for a credited account. The gate must now fail OPEN on an
  // unknown (null) balance while still blocking on a KNOWN balance below the cost.

  it("unknown (null) balance → Submit ENABLED, no Insufficient-credits warning", () => {
    render(
      <AskAnExpertModal
        open
        onClose={vi.fn()}
        projectId="proj-1"
        creditsRemaining={null}
      />,
    );
    expect(screen.queryByText(/insufficient credits/i)).toBeNull();
    const submitBtn = screen.getByRole("button", { name: /^submit/i });
    expect(submitBtn).not.toBeDisabled();
  });

  it("known balance < 5 → Submit DISABLED + Insufficient-credits warning", () => {
    render(
      <AskAnExpertModal
        open
        onClose={vi.fn()}
        projectId="proj-1"
        creditsRemaining={2}
      />,
    );
    expect(screen.getByText(/insufficient credits/i)).toBeInTheDocument();
    const submitBtn = screen.getByRole("button", { name: /^submit/i });
    expect(submitBtn).toBeDisabled();
  });

  it("known balance >= 5 (reported 15) → Submit ENABLED, no warning", () => {
    render(
      <AskAnExpertModal
        open
        onClose={vi.fn()}
        projectId="proj-1"
        creditsRemaining={15}
      />,
    );
    expect(screen.queryByText(/insufficient credits/i)).toBeNull();
    const submitBtn = screen.getByRole("button", { name: /^submit/i });
    expect(submitBtn).not.toBeDisabled();
  });
});

describe("AskAnExpertCard — live balance gate (#357 attempt 2)", () => {
  // Regression for the SECOND attempt at EBATT-BUGFIX-357. Attempt 1 only
  // fail-opened on a null/error SSR balance, which did not fix the reported bug:
  // the modal still false-blocked Submit for a credited account because the
  // `creditsRemaining` PROP was a STALE server-render snapshot (e.g. 0 captured
  // before a credit grant / served from the RSC router cache). The card now
  // fetches the LIVE balance from GET /api/credits/balance — the same endpoint
  // the Credits page uses — and gates the modal on that value. The server-side
  // 402 at POST /api/v1/expert-requests remains the authoritative gate.

  function stubBalanceFetch(
    impl: ReturnType<typeof vi.fn>,
  ): ReturnType<typeof vi.fn> {
    vi.stubGlobal("fetch", impl);
    return impl;
  }

  it("STALE-OVERRIDE: stale prop=0 but live=15 → Submit ENABLED, no warning", async () => {
    stubBalanceFetch(
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          balance: { total_credits: 15 },
        }),
      }),
    );
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={0}
        existingRequest={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^submit/i }),
      ).not.toBeDisabled(),
    );
    expect(screen.queryByText(/insufficient credits/i)).toBeNull();
  });

  it("LIVE-INSUFFICIENT: prop=10 but live=2 → Submit DISABLED + warning", async () => {
    stubBalanceFetch(
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          success: true,
          balance: { total_credits: 2 },
        }),
      }),
    );
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^submit/i })).toBeDisabled(),
    );
    expect(screen.getByText(/insufficient credits/i)).toBeInTheDocument();
  });

  it("FETCH-FAILURE FALLBACK: prop=12, fetch rejects → Submit ENABLED, no crash", async () => {
    const fetchMock = stubBalanceFetch(
      vi.fn().mockRejectedValue(new Error("network down")),
    );
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={12}
        existingRequest={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(
      screen.getByRole("button", { name: /^submit/i }),
    ).not.toBeDisabled();
    expect(screen.queryByText(/insufficient credits/i)).toBeNull();
  });
});

describe("AskAnExpertModal — cal.com booking step (EBATT-283 S5)", () => {
  const BOOKING_URL = "https://book.ethospower.ai/vanya";

  // Flag-off behaviour (submit → close + onSubmitted) is already proven by the
  // EBATT-225 modal tests above, which run with the flag unset. These cases
  // cover only the new flag-ON booking step.
  function renderWithBooking(id: string, fns: { onSubmitted: () => void; onClose: () => void }) {
    vi.stubEnv("NEXT_PUBLIC_EXPERT_BOOKING_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_CALCOM_BOOKING_URL", BOOKING_URL);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ success: true, result: { expertRequestId: id } }),
      }),
    );
    render(
      <AskAnExpertModal open projectId="proj-1" creditsRemaining={10} {...fns} />,
    );
    fireEvent.change(screen.getByLabelText(/your question for the expert/i), {
      target: { value: "q".repeat(60) },
    });
    fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
  }

  it("flag ON: a successful submit advances to the booking step and defers onSubmitted/onClose", async () => {
    const onSubmitted = vi.fn();
    const onClose = vi.fn();
    renderWithBooking("er_book", { onSubmitted, onClose });
    await waitFor(() =>
      expect(screen.getByText(/book your call/i)).toBeInTheDocument(),
    );
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("cal-embed")).toHaveAttribute(
      "data-callink",
      "vanya",
    );
  });

  it("flag ON: the Skip control calls onSubmitted(expertRequestId) then onClose", async () => {
    const onSubmitted = vi.fn();
    const onClose = vi.fn();
    renderWithBooking("er_skip", { onSubmitted, onClose });
    fireEvent.click(await screen.findByRole("button", { name: /skip/i }));
    expect(onSubmitted).toHaveBeenCalledWith("er_skip");
    expect(onClose).toHaveBeenCalled();
  });

  it("flag ON: the new-tab fallback link targets the booking URL with expertRequestId metadata", async () => {
    renderWithBooking("er_link", { onSubmitted: vi.fn(), onClose: vi.fn() });
    const link = await screen.findByRole("link", { name: /book in a new tab/i });
    const href = link.getAttribute("href") ?? "";
    expect(href).toContain(BOOKING_URL);
    expect(href).toContain("metadata[expertRequestId]=er_link");
  });
});

describe("Calculator Expert Review CTA regression guard (#159)", () => {
  // The Cosmic cutover split IEEE485SizingCalculator.tsx into a thin variant router
  // (38 lines, no CTA markup of its own), so #159's invariant now lives in the two
  // implementations. Guarding both is strictly stronger than the old single-file check.
  const ieee485Paths = [
    "../../components/tools/CosmicIEEE485SizingCalculator.tsx",
    "../../components/tools/LegacyIEEE485SizingCalculator.tsx",
  ].map((rel) => path.resolve(__dirname, rel));

  const h2VentPath = path.resolve(
    __dirname,
    "../../components/tools/LegacyHydrogenVentingCalculator.tsx",
  );

  it("neither IEEE485 variant routes Get Expert Review to /contact", () => {
    for (const p of ieee485Paths) {
      const source = fs.readFileSync(p, "utf8");
      expect(source, p).not.toMatch(/href=["']\/contact["']/);
      expect(source, p).toContain("AskAnExpertModal");
      expect(source, p).toMatch(/openAskExpert/);
    }
  });

  it("LegacyHydrogenVentingCalculator no longer routes Get Expert Review to /contact", () => {
    const source = fs.readFileSync(h2VentPath, "utf8");
    expect(source).not.toMatch(/href=["']\/contact["']/);
    expect(source).toContain("AskAnExpertModal");
    expect(source).toMatch(/openAskExpert/);
  });
});

describe("ExpertQueueClient (EBATT-225 Sprint 4)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          result: {
            pending: [
              {
                request: {
                  id: "er_1",
                  status: "pending",
                  submitted_at: Math.floor(Date.now() / 1000) - 1800,
                  claimed_at: null,
                  question_body: "test question body",
                },
                project: {
                  projectId: "p1",
                  projectName: "P1",
                  projectCode: "P-1",
                  stage: 9,
                },
                questionExcerpt: "test question body",
              },
            ],
            inProgressByMe: [],
          },
        }),
      }),
    );
  });

  it("fetches /api/v1/expert-queue on mount and renders Expert Queue heading + project name", async () => {
    render(<ExpertQueueClient />);
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: /expert queue/i }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("P1")).toBeInTheDocument();
    expect(screen.getByText(/test question body/i)).toBeInTheDocument();
  });
});

describe("AskAnExpertCard — reviewed-design link (EBATT-882 Sprint 3)", () => {
  it("shows the reviewed-design link when the offer is on sale", () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in jsdom"));

    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={null}
        reviewedDesignOn
      />,
    );

    const link = screen.getByRole("link", { name: /get a reviewed design/i });
    expect(link).toHaveAttribute("href", "/reviewed-design");
    expect(screen.getByRole("button", { name: /request review/i })).toBeInTheDocument();
  });

  it("omits the link when the offer is off and leaves the request-review modal unchanged", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in jsdom"));

    render(
      <AskAnExpertCard projectId="proj-1" creditsRemaining={10} existingRequest={null} />,
    );
    expect(screen.queryByRole("link", { name: /get a reviewed design/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /request review/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    cleanup();
    render(
      <AskAnExpertCard
        projectId="proj-1"
        creditsRemaining={10}
        existingRequest={null}
        reviewedDesignOn={false}
      />,
    );
    expect(screen.queryByRole("link", { name: /get a reviewed design/i })).toBeNull();
    expect(screen.getByRole("button", { name: /request review/i })).toBeInTheDocument();
  });
});
