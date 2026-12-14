// @vitest-environment jsdom
/**
 * EBATT-723 Sprint 6 (SPEC §5 S6 cases 13-14; plan §70.2): the two mounts. `/tools` keeps its five
 * calculator cards and adds no request on an ordinary view, fetches once on `survey=answers` and
 * renders the card above them; the manufacturer portal renders the vendor card before the portal
 * client.
 *
 * `useSearchParams` and `sendInterviewRequest` are mocked (the latter inside the real request
 * library, so the expected request is the shipped builder's), and the heavy portal client is
 * stubbed. `survey=answers`, never `welcome=true`, is the user's trigger here: `InterviewWaitingPrompt`
 * would add its own GET on `welcome=true` and the request count would be two.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

const nav = vi.hoisted(() => ({ params: null as URLSearchParams | null }));
const api = vi.hoisted(() => ({ sendInterviewRequest: vi.fn() }));

vi.mock("next/navigation", () => ({ useSearchParams: () => nav.params }));
vi.mock("@/lib/interviews/interview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/interview-api")>();
  return { ...actual, sendInterviewRequest: api.sendInterviewRequest };
});
vi.mock("@/components/manufacturer/ManufacturerPortalClient", () => ({
  default: () => React.createElement("div", { "data-testid": "portal-client-stub" }),
}));
// EBATT-895 Sprint 3: the tools index page now imports the server-only brand module.
// EBATT-995 Sprint 5: generateMetadata also reaches @/lib/seo/metadata, which imports "server-only".
vi.mock("server-only", () => ({}));
vi.mock("@/lib/tenant/brand", () => ({
  getRequestTenantBrand: async () => ({
    tenantId: "ebatt",
    displayName: "eBatt.ai",
    productName: null,
    logoUrl: null,
    primaryColorHex: null,
  }),
  brandPageMetadata: (page: unknown) => page,
}));

import ToolsPage from "@/app/tools/page";
import ManufacturerPortalPage from "@/app/manufacturer/portal/page";
import { needsSurveySet } from "@/lib/interviews/content/question-bank";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { needsSurveyOfferRequest } from "@/lib/interviews/needs-survey-api";
import { NEEDS_SURVEY_ROLE_CHOICES } from "@/lib/interviews/needs-survey-bodies";
import type { NeedsSurveyView } from "@/lib/interviews/needs-survey-bodies";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

const HEADING = "Five optional questions from eBatt Limited";
const QUESTIONS = (needsSurveySet()?.questions ?? []).map((question) => ({
  id: question.id,
  order: question.order,
  rev: question.rev,
  text: question.text,
  answerKind: question.answerKind,
}));

function offerView(audience: "user" | "vendor"): NeedsSurveyView {
  return {
    audience,
    offer: true,
    reason: null,
    answered: false,
    setVersion: "NS@1",
    questions: QUESTIONS,
    choices: { roles: NEEDS_SURVEY_ROLE_CHOICES, sectors: INTERVIEW_SECTORS },
    consentText: activeConsentText(),
  };
}

beforeEach(() => {
  nav.params = null;
  api.sendInterviewRequest.mockReset();
});

afterEach(cleanup);

describe("EBATT-723 Sprint 6 — survey card mounts", () => {
  it("leaves an ordinary /tools view at five cards with no request (case 1)", async () => {
    nav.params = null;
    const { container } = render(<ToolsPage />);
    await act(async () => {});
    expect(container.querySelectorAll("a.card")).toHaveLength(5);
    expect(screen.queryByText(HEADING)).toBeNull();
    expect(api.sendInterviewRequest).not.toHaveBeenCalled();
  });

  it("shows the user card on /tools?survey=answers with exactly one GET (case 2)", async () => {
    nav.params = new URLSearchParams("survey=answers");
    api.sendInterviewRequest.mockResolvedValue({ ok: true, status: 200, result: offerView("user") });
    const { container } = render(<ToolsPage />);
    await screen.findByText(HEADING);
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest.mock.calls[0][0]).toEqual(needsSurveyOfferRequest("user"));
    expect(api.sendInterviewRequest.mock.calls[0][0].path).toBe(
      "/api/v1/interviews/needs-survey?audience=user",
    );
    expect(container.querySelectorAll("a.card")).toHaveLength(5);
  });

  it("shows the vendor card before the portal client on the manufacturer portal (case 3)", async () => {
    nav.params = null;
    api.sendInterviewRequest.mockResolvedValue({ ok: true, status: 200, result: offerView("vendor") });
    render(<ManufacturerPortalPage />);
    const heading = await screen.findByText(HEADING);
    const stub = screen.getByTestId("portal-client-stub");
    expect(stub).toBeInTheDocument();
    expect(api.sendInterviewRequest).toHaveBeenCalledTimes(1);
    expect(api.sendInterviewRequest.mock.calls[0][0]).toEqual(needsSurveyOfferRequest("vendor"));
    expect(api.sendInterviewRequest.mock.calls[0][0].path).toBe(
      "/api/v1/interviews/needs-survey?audience=vendor",
    );
    const position = heading.compareDocumentPosition(stub);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
