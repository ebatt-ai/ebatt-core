// @vitest-environment jsdom
/**
 * EBATT-723 Sprint 7 (SPEC §4.11 as amended by A2; §5 S6 case 12; plan §82.2): the entry link's
 * mount inside the real `FeedbackWidget` (A2's private inner component).
 *
 * The panel, the project-context provider and the app router are stubbed, because none is this
 * test's subject; the feedback provider, the button and the link are real. Cases: a closed panel
 * issues no request (the ordinary page view, SPEC §7); opening issues exactly one survey GET and
 * shows the invitation link inside the widget; an answerer sees the answers link and the open panel
 * asks nothing more.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/tools",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));
vi.mock("@/contexts/ProjectContextProvider", () => ({
  ProjectContextProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});

import FeedbackWidget from "@/components/feedback/FeedbackWidget";
import { INTERVIEW_ENTRY_LABEL, SURVEY_ENTRY_LABEL } from "@/components/interview/InterviewEntryLink";
import { needsSurveyOfferRequest } from "@/lib/interviews/needs-survey-api";
import type { NeedsSurveyView } from "@/lib/interviews/needs-survey-bodies";

const OPEN_BUTTON = "Report a bug or suggest a feature";

function surveyView(over: Partial<NeedsSurveyView>): NeedsSurveyView {
  return {
    audience: "user",
    offer: false,
    reason: null,
    answered: false,
    setVersion: null,
    questions: [],
    choices: null,
    consentText: null,
    ...over,
  };
}

const okCall = (view: NeedsSurveyView): Record<string, unknown> => ({ ok: true, status: 200, result: view });

function renderWidget(): ReturnType<typeof render> {
  return render(
    <FeedbackWidget>
      <p>page content</p>
    </FeedbackWidget>,
  );
}

/** Let the mocked request's promise settle so a "renders nothing" assertion is not vacuous. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  api.sendInterviewRequest.mockReset();
  api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "no_open_cohort" })));
});

afterEach(cleanup);

describe("EBATT-723 Sprint 7 — the entry link inside FeedbackWidget", () => {
  it("issues no request and renders no link while the panel is closed", async () => {
    renderWidget();
    await settle();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks once on open and shows the invitation link inside the widget", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "invited", answered: false })));
    const { container } = renderWidget();
    await userEvent.click(screen.getByRole("button", { name: OPEN_BUTTON }));

    const link = await within(container).findByRole("link", { name: INTERVIEW_ENTRY_LABEL });
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest).toHaveBeenCalledWith(needsSurveyOfferRequest("user"));
    expect(link).toHaveAttribute("href", "/interview");
  });

  it("shows the answers link to an answerer and asks nothing more while open", async () => {
    api.sendInterviewRequest.mockResolvedValue(okCall(surveyView({ reason: "already_answered", answered: true })));
    const { container } = renderWidget();
    await userEvent.click(screen.getByRole("button", { name: OPEN_BUTTON }));

    const link = await within(container).findByRole("link", { name: SURVEY_ENTRY_LABEL });
    expect(link).toHaveAttribute("href", "/tools?survey=answers");
    await settle();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
  });
});
