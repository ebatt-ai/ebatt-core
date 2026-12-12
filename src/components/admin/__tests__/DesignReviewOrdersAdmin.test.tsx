// @vitest-environment jsdom
/**
 * Panel tests for DesignReviewOrdersAdmin (EBATT-882 Sprint 4, plan §14.5).
 * The fixture records no reviewed-design price (operator amendment 2): the
 * price cell renders the em dash and no price literal appears in this file.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import DesignReviewOrdersAdmin from "@/components/admin/DesignReviewOrdersAdmin";

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

const ORDER = {
  id: "dro_test",
  scope: "single_system",
  priceMinor: null,
  currency: "USD",
  status: "requested",
  termsVersion: "draft-0",
  termsAcceptedAt: "2026-01-01T00:00:00.000Z",
  notes: null,
  createdAt: "2026-01-01 00:00:00",
  updatedAt: "2026-01-01 00:00:00",
  userEmail: "a@ebatt882.invalid",
};

const ORDER_IN_REVIEW = { ...ORDER, status: "in_review" };

function listResponse(order: unknown): Response {
  return jsonResponse(true, 200, { result: { orders: [order] } });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DesignReviewOrdersAdmin", () => {
  it("should render the order's account, scope, status and em-dash price", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => listResponse(ORDER)));
    render(<DesignReviewOrdersAdmin />);

    expect(await screen.findByText("a@ebatt882.invalid")).toBeInTheDocument();
    expect(screen.getByText("One system")).toBeInTheDocument();
    // The price cell and the empty notes cell both render the em dash.
    expect(screen.getAllByText("—")).toHaveLength(2);
    expect(screen.getByLabelText("Status for dro_test")).toHaveValue("requested");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("should PATCH the selected status and reload the list", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(listResponse(ORDER))
      .mockResolvedValueOnce(jsonResponse(true, 200, { result: { id: "dro_test", status: "in_review" } }))
      .mockResolvedValueOnce(listResponse(ORDER_IN_REVIEW));
    vi.stubGlobal("fetch", fetchMock);
    render(<DesignReviewOrdersAdmin />);

    const select = await screen.findByLabelText("Status for dro_test");
    fireEvent.change(select, { target: { value: "in_review" } });

    await waitFor(() => expect(select).toHaveValue("in_review"));
    const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(patchCall?.[0]).toBe("/api/v1/admin/design-reviews");
    expect(patchCall?.[1]).toMatchObject({
      method: "PATCH",
      credentials: "include",
      body: JSON.stringify({ id: "dro_test", status: "in_review" }),
    });
  });

  it("should keep the previous status and show the banner when PATCH is refused", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(listResponse(ORDER))
      .mockResolvedValueOnce(
        jsonResponse(false, 403, {
          error: { message: "This action is limited to platform operator staff." },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<DesignReviewOrdersAdmin />);

    const select = await screen.findByLabelText("Status for dro_test");
    fireEvent.change(select, { target: { value: "in_review" } });

    expect(
      await screen.findByText("This action is limited to platform operator staff."),
    ).toBeInTheDocument();
    expect(select).toHaveValue("requested");
  });

  it("should show the banner and no table when the list request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(false, 500, { error: { message: "Boom" } })));
    render(<DesignReviewOrdersAdmin />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Boom");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
