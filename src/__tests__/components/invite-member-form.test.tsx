// @vitest-environment jsdom
/**
 * EBATT-669 Sprint 6: InviteMemberForm.
 *
 * Proves the POST body (defaults member/own), the emailSent-true and emailSent-false messages
 * (the latter never claims "Email sent."), the API 409 message with no onInvited call, the
 * network fallback, the owner option gate, and the disabled button while the request is in flight.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import InviteMemberForm from "@/components/orgs/InviteMemberForm";

const ENDPOINT = "/api/v1/orgs/current/invitations";
const ok201 = (body: unknown) => ({ ok: true, status: 201, json: async () => body });

let mockFetch: ReturnType<typeof vi.fn>;
let onInvited: ReturnType<typeof vi.fn> & (() => void);

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
  onInvited = vi.fn() as unknown as ReturnType<typeof vi.fn> & (() => void);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function send(): void {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
}

function bodies(): unknown[] {
  return mockFetch.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

describe("InviteMemberForm (EBATT-669 Sprint 6)", () => {
  it("POSTs email with the default member/own role and access", async () => {
    mockFetch.mockResolvedValue(ok201({ success: true, result: { emailSent: true } }));
    render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);

    send();

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe(ENDPOINT);
    expect((init as RequestInit).method).toBe("POST");
    expect(bodies()).toEqual([{ email: "new@example.com", role: "member", projectAccess: "own" }]);
  });

  it("shows 'Email sent.' only when the server says emailSent true, and calls onInvited", async () => {
    mockFetch.mockResolvedValue(ok201({ success: true, result: { emailSent: true } }));
    render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);

    send();

    expect(await screen.findByRole("status")).toHaveTextContent("Invitation saved. Email sent.");
    expect(onInvited).toHaveBeenCalledTimes(1);
  });

  it("gives the sign-in instruction without claiming delivery when emailSent is false", async () => {
    mockFetch.mockResolvedValue(ok201({ success: true, result: { emailSent: false } }));
    render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);

    send();

    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(`${window.location.origin}/auth/login`);
    expect(status.textContent).not.toContain("Email sent.");
    expect(onInvited).toHaveBeenCalledTimes(1);
  });

  it("shows the API 409 message in an alert and does not call onInvited", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ success: false, error: { message: "new@example.com is already a member of Kereru Power." } }),
    });
    render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);

    send();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "new@example.com is already a member of Kereru Power.",
    );
    expect(onInvited).not.toHaveBeenCalled();
  });

  it("shows the fallback sentence when the fetch rejects", async () => {
    mockFetch.mockRejectedValue(new Error("offline"));
    render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);

    send();

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the invitation.");
    expect(onInvited).not.toHaveBeenCalled();
  });

  it("offers the Owner role only when canGrantOwner is true", () => {
    const first = render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);
    expect(within(screen.getByLabelText("Role")).queryByRole("option", { name: "Owner" })).not.toBeInTheDocument();
    first.unmount();

    render(<InviteMemberForm canGrantOwner={true} onInvited={onInvited} />);
    expect(within(screen.getByLabelText("Role")).getByRole("option", { name: "Owner" })).toBeInTheDocument();
  });

  it("disables the button while the request is in flight", async () => {
    let resolve: (value: unknown) => void = () => {};
    mockFetch.mockImplementation(() => new Promise((done) => { resolve = done; }));
    render(<InviteMemberForm canGrantOwner={false} onInvited={onInvited} />);

    send();

    await waitFor(() => expect(screen.getByRole("button", { name: "Send invitation" })).toBeDisabled());
    resolve(ok201({ success: true, result: { emailSent: true } }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send invitation" })).not.toBeDisabled());
  });
});
