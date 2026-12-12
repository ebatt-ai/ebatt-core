// @vitest-environment jsdom
/**
 * EBATT-967 Sprint 3 — the operator Testimonials panel (spec §8.1 cases 39–47).
 * Sprint 4 adds the tally section (case 52) and the in-flight / action-body checks (amendment A2).
 * Fetch is stubbed by URL and method; the tally stub returns an empty list for the row cases.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import TestimonialsAdmin from "@/components/admin/TestimonialsAdmin";
import type { AdminTestimonial } from "@/lib/testimonials/operator";
import type { TestimonialFeatureId } from "@/lib/testimonials/types";

const ROW: AdminTestimonial = {
  id: "t1",
  body: "A clean testimonial body long enough.",
  byline: "Sarah K.",
  email: "author@example.com",
  featuresTicked: ["ieee485"],
  featuresProven: ["ieee485"],
  status: "submitted",
  submittedAt: "2026-12-11 09:00:00",
  decidedAt: null,
};

const APPROVED: AdminTestimonial = {
  ...ROW,
  id: "t2",
  body: "An already approved testimonial body.",
  status: "approved",
  submittedAt: "2026-12-10 08:00:00",
  decidedAt: "2026-12-11 10:00:00",
};

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

type FetchHandler = (
  input: string | URL | Request,
  init?: RequestInit,
) => Response | Promise<Response>;

interface Routes {
  list?: FetchHandler;
  tally?: FetchHandler;
  decision?: FetchHandler;
}

/** URL- and method-keyed fetch stub; the decision POST is checked before the list URL. */
function stubRoutes(routes: Routes = {}): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (init?.method === "POST") {
        return (
          routes.decision ??
          ((): Response =>
            jsonResponse(true, 200, {
              result: { testimonial: { id: "t1", status: "approved" } },
            }))
        )(input, init);
      }
      if (String(input).includes("/tally")) {
        return (routes.tally ?? ((): Response => jsonResponse(true, 200, { result: { tally: [] } })))(
          input,
          init,
        );
      }
      return (
        routes.list ??
        ((): Response => jsonResponse(true, 200, { result: { testimonials: [ROW] } }))
      )(input, init);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const rowOf = (body: string): HTMLElement => {
  const cell = screen.getByText(body);
  const row = cell.closest("tr");
  if (!row) throw new Error(`no row for ${body}`);
  return row as HTMLElement;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TestimonialsAdmin", () => {
  it("renders the five headers and one row's words, name, features and sent date (case 39)", async () => {
    stubRoutes();
    render(<TestimonialsAdmin />);

    const table = await screen.findByRole("table");
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Words",
      "Name",
      "Ticked",
      "Proven",
      "Sent",
    ]);
    expect(within(table).getByText("A clean testimonial body long enough.")).toBeInTheDocument();
    expect(within(table).getByText("Sarah K.")).toBeInTheDocument();
    expect(within(table).getAllByText("IEEE 485 battery sizing")).toHaveLength(2);
    expect(within(table).getByText("2026-12-11")).toBeInTheDocument();
  });

  it("shows Approve and Decline on submitted and Take down on approved (case 40)", async () => {
    stubRoutes({ list: () => jsonResponse(true, 200, { result: { testimonials: [ROW, APPROVED] } }) });
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");

    const submitted = rowOf("A clean testimonial body long enough.");
    expect(within(submitted).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(within(submitted).getByRole("button", { name: "Decline" })).toBeInTheDocument();
    expect(within(submitted).queryByRole("button", { name: "Take down" })).not.toBeInTheDocument();

    const approved = rowOf("An already approved testimonial body.");
    expect(within(approved).getByRole("button", { name: "Take down" })).toBeInTheDocument();
    expect(within(approved).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(within(approved).queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
  });

  it("POSTs the approve action and renders the reloaded row (case 41)", async () => {
    let listRows: AdminTestimonial[] = [ROW];
    const fetchMock = stubRoutes({
      list: () => jsonResponse(true, 200, { result: { testimonials: listRows } }),
      decision: () => {
        listRows = [APPROVED];
        return jsonResponse(true, 200, {
          result: { testimonial: { id: "t1", status: "approved" } },
        });
      },
    });
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Take down" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();

    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === "POST");
    expect(postCall).toBeDefined();
    expect(String(postCall?.[0])).toBe("/api/v1/admin/testimonials/t1/decision");
    expect(postCall?.[1]?.credentials).toBe("include");
    expect((postCall?.[1]?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json",
    );
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({ action: "approve" });
  });

  it("renders the exact hash-mismatch line in an alert and keeps the row (case 42)", async () => {
    stubRoutes({
      decision: () =>
        jsonResponse(false, 409, {
          error: { message: "These words changed after they were sent. Not approved." },
        }),
    });
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("These words changed after they were sent. Not approved.");
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("renders the empty state and no table for an empty list (case 43)", async () => {
    stubRoutes({ list: () => jsonResponse(true, 200, { result: { testimonials: [] } }) });
    render(<TestimonialsAdmin />);

    expect(await screen.findByText("No testimonials waiting.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders nothing when either fetch answers 404 (case 44)", async () => {
    const listOff = stubRoutes({
      list: () => jsonResponse(false, 404, { error: { message: "Not found" } }),
    });
    const first = render(<TestimonialsAdmin />);
    await waitFor(() => expect(listOff).toHaveBeenCalledTimes(2));
    expect(first.container).toBeEmptyDOMElement();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    const tallyOff = stubRoutes({
      tally: () => jsonResponse(false, 404, { error: { message: "Not found" } }),
    });
    const second = render(<TestimonialsAdmin />);
    await waitFor(() => expect(tallyOff).toHaveBeenCalledTimes(2));
    expect(second.container).toBeEmptyDOMElement();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders a failed load's envelope message in an alert and no table (case 45)", async () => {
    stubRoutes({
      list: () => jsonResponse(false, 500, { error: { message: "Testimonials unavailable" } }),
    });
    render(<TestimonialsAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Testimonials unavailable");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    cleanup();
    vi.unstubAllGlobals();
    stubRoutes({
      tally: () => jsonResponse(false, 500, { error: { message: "Tally unavailable" } }),
    });
    render(<TestimonialsAdmin />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Tally unavailable");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("drops unknown ticked ids and renders an empty proven cell (case 46)", async () => {
    stubRoutes({
      list: () =>
        jsonResponse(true, 200, {
          result: {
            testimonials: [
              {
                ...ROW,
                featuresTicked: ["ieee485", "bogus"] as TestimonialFeatureId[],
                featuresProven: [] as TestimonialFeatureId[],
              },
            ],
          },
        }),
    });
    render(<TestimonialsAdmin />);
    const table = await screen.findByRole("table");

    const cells = within(table).getAllByRole("cell");
    expect(cells[2].textContent).toBe("IEEE 485 battery sizing");
    expect(cells[3].textContent).toBe("");
  });

  it("never renders the author's email or a sixth named header (case 47)", async () => {
    stubRoutes();
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");

    expect(screen.queryByText("author@example.com")).not.toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(5);
    expect(screen.queryByRole("columnheader", { name: "Email" })).not.toBeInTheDocument();
  });

  it("renders the tally heading and the non-zero entries above the table, and nothing at all-zero (case 52)", async () => {
    stubRoutes({
      tally: () =>
        jsonResponse(true, 200, {
          result: {
            tally: [
              { id: "ieee485", label: "IEEE 485 battery sizing", count: 3 },
              { id: "h2venting", label: "Hydrogen venting (EN 50272-2)", count: 1 },
              { id: "ups", label: "UPS battery sizing", count: 0 },
            ],
          },
        }),
    });
    render(<TestimonialsAdmin />);
    const table = await screen.findByRole("table");

    const heading = screen.getByRole("heading", {
      name: "Features ticked as happy with (every testimonial sent, published or not)",
    });
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["IEEE 485 battery sizing (3)", "Hydrogen venting (EN 50272-2) (1)"]);
    expect(
      heading.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    cleanup();
    vi.unstubAllGlobals();
    stubRoutes({
      tally: () =>
        jsonResponse(true, 200, {
          result: {
            tally: [
              { id: "ieee485", label: "IEEE 485 battery sizing", count: 0 },
              { id: "h2venting", label: "Hydrogen venting (EN 50272-2)", count: 0 },
            ],
          },
        }),
    });
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("disables every action button while a decision is in flight (amendment A2)", async () => {
    let settle: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => {
      settle = resolve;
    });
    stubRoutes({
      list: () => jsonResponse(true, 200, { result: { testimonials: [ROW, APPROVED] } }),
      decision: () => pending,
    });
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");

    fireEvent.click(within(rowOf("A clean testimonial body long enough.")).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      for (const button of screen.getAllByRole("button")) {
        expect(button).toBeDisabled();
      }
    });

    settle(
      jsonResponse(true, 200, { result: { testimonial: { id: "t1", status: "approved" } } }),
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    });
  });

  it("posts decline and take_down with their action bodies (amendment A2)", async () => {
    const fetchMock = stubRoutes({
      list: () => jsonResponse(true, 200, { result: { testimonials: [ROW, APPROVED] } }),
    });
    render(<TestimonialsAdmin />);
    await screen.findByRole("table");

    fireEvent.click(
      within(rowOf("A clean testimonial body long enough.")).getByRole("button", { name: "Decline" }),
    );
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          (call) =>
            call[1]?.method === "POST" &&
            String(call[0]) === "/api/v1/admin/testimonials/t1/decision" &&
            JSON.parse(String(call[1]?.body)).action === "decline",
        ),
      ).toBe(true);
    });

    fireEvent.click(
      within(rowOf("An already approved testimonial body.")).getByRole("button", { name: "Take down" }),
    );
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          (call) =>
            call[1]?.method === "POST" &&
            String(call[0]) === "/api/v1/admin/testimonials/t2/decision" &&
            JSON.parse(String(call[1]?.body)).action === "take_down",
        ),
      ).toBe(true);
    });
  });
});
