// @vitest-environment jsdom
/**
 * EBATT-669 Sprint 6: OrgMembersClient.
 *
 * `fetch` is stubbed per URL (the org-switcher.test.tsx pattern). Proves the section and heading
 * render before either read answers, the 403 message lands in an alert with no table, the member
 * and invitation rows (with Expired and the fallback email), the empty-invitation line, the
 * owner-only role option, the re-fetch after an invite, and that no PATCH/DELETE is ever issued.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import OrgMembersClient from "@/components/orgs/OrgMembersClient";

const MEMBERS_PATH = "/api/v1/orgs/current/members";
const CURRENT_PATH = "/api/v1/orgs/current";
const ORG = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };

const MEMBERS = [
  { userId: "u1", email: "ada@example.com", firstName: "Ada", lastName: "Lovelace", role: "owner" as const, projectAccess: "all" as const, source: "operator" as const, joinedAt: "2026-01-02T03:04:05.000Z" },
  { userId: "u2", email: "nameless@example.com", firstName: null, lastName: null, role: "member" as const, projectAccess: "own" as const, source: "invitation" as const, joinedAt: "2026-02-03T00:00:00.000Z" },
];

const INVITATIONS = [
  { id: "inv_1", email: "pending@example.com", role: "member" as const, projectAccess: "team" as const, expiresAt: "2026-03-04T00:00:00.000Z", expired: false },
  { id: "inv_2", email: "expired@example.com", role: "viewer" as const, projectAccess: "own" as const, expiresAt: "2025-01-01T00:00:00.000Z", expired: true },
];

const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const errJson = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });
const membersBody = (members: unknown[], invitations: unknown[]) => ({
  success: true,
  result: { org: ORG, members, invitations },
});
const currentBody = (membershipRole: string | null) => ({ success: true, result: { membershipRole } });

let mockFetch: ReturnType<typeof vi.fn>;

function stubReads(options: {
  members?: () => unknown;
  current?: () => unknown;
} = {}): void {
  mockFetch.mockImplementation((url: string) => {
    if (url === MEMBERS_PATH) return (options.members ?? (() => okJson(membersBody(MEMBERS, INVITATIONS))))();
    if (url === CURRENT_PATH) return (options.current ?? (() => okJson(currentBody("owner"))))();
    return Promise.reject(new Error(`unexpected fetch ${url}`));
  });
}

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
  stubReads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OrgMembersClient (EBATT-669 Sprint 6)", () => {
  it("renders the section and heading while both reads are still pending", () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    render(<OrgMembersClient />);

    expect(screen.getByTestId("org-members-page")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Members", level: 1 })).toBeInTheDocument();
  });

  it("shows the API denial in an alert and no table", async () => {
    stubReads({
      members: () => errJson(403, {
        success: false,
        error: { message: "Only an owner or admin of Kereru Power can manage members." },
      }),
    });
    render(<OrgMembersClient />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only an owner or admin of Kereru Power can manage members.",
    );
    expect(screen.queryAllByRole("table")).toHaveLength(0);
  });

  it("renders member rows with the name fallback and invitation rows with Expired", async () => {
    render(<OrgMembersClient />);

    const membersTable = await screen.findByRole("table", { name: "Members of Kereru Power" });
    expect(within(membersTable).getByText("Ada Lovelace")).toBeInTheDocument();
    // The fallback name and the Email column both carry the address.
    expect(within(membersTable).getAllByText("nameless@example.com")).toHaveLength(2);
    expect(within(membersTable).getByText("Owner")).toBeInTheDocument();
    expect(within(membersTable).getByText("2026-01-02")).toBeInTheDocument();

    const invitationsTable = screen.getByRole("table", { name: "Pending invitations" });
    expect(within(invitationsTable).getByText("pending@example.com")).toBeInTheDocument();
    expect(within(invitationsTable).getByText("2026-03-04")).toBeInTheDocument();
    expect(within(invitationsTable).getByText("Expired")).toBeInTheDocument();
  });

  it("says there are no pending invitations when the list is empty", async () => {
    stubReads({ members: () => okJson(membersBody(MEMBERS, [])) });
    render(<OrgMembersClient />);

    expect(await screen.findByText("No pending invitations.")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Pending invitations" })).not.toBeInTheDocument();
  });

  it("offers Owner only when the current read says the viewer is an owner", async () => {
    render(<OrgMembersClient />);
    const ownerSelect = await screen.findByLabelText("Role");
    expect(within(ownerSelect).getByRole("option", { name: "Owner" })).toBeInTheDocument();
  });

  it("hides Owner for an admin viewer", async () => {
    stubReads({ current: () => okJson(currentBody("admin")) });
    render(<OrgMembersClient />);

    const select = await screen.findByLabelText("Role");
    expect(within(select).queryByRole("option", { name: "Owner" })).not.toBeInTheDocument();
  });

  it("hides Owner when the current read fails", async () => {
    stubReads({ current: () => errJson(500, { success: false }) });
    render(<OrgMembersClient />);

    const select = await screen.findByLabelText("Role");
    expect(within(select).queryByRole("option", { name: "Owner" })).not.toBeInTheDocument();
  });

  it("re-reads the members list after a successful invite and never issues PATCH or DELETE", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === MEMBERS_PATH) return Promise.resolve(okJson(membersBody(MEMBERS, INVITATIONS)));
      if (url === CURRENT_PATH) return Promise.resolve(okJson(currentBody("owner")));
      if (url === "/api/v1/orgs/current/invitations" && init?.method === "POST") {
        return Promise.resolve({ ok: true, status: 201, json: async () => ({ success: true, result: { emailSent: true } }) });
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    });
    render(<OrgMembersClient />);

    await screen.findByRole("table", { name: "Members of Kereru Power" });
    expect(mockFetch.mock.calls.filter(([url]) => url === MEMBERS_PATH)).toHaveLength(1);

    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Invitation saved. Email sent.");
    await waitFor(() =>
      expect(mockFetch.mock.calls.filter(([url]) => url === MEMBERS_PATH)).toHaveLength(2),
    );
    const methods = mockFetch.mock.calls.map(([, init]) => (init as RequestInit | undefined)?.method ?? "GET");
    expect(methods).not.toContain("PATCH");
    expect(methods).not.toContain("DELETE");
  });
});
