// @vitest-environment jsdom
/**
 * EBATT-669 Sprint 6: the AccountMenu "Organisation" link and the mounted OrgSwitcher (A8).
 *
 * The real menu is opened. GET /api/v1/orgs is stubbed: a personal-only list shows no link and
 * no "Acting as" group; personal + business shows the /org link and two menuitemradio options;
 * a rejected fetch leaves both absent while Credits and Sign out still render.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import AccountMenu from "@/components/layout/AccountMenu";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";

const PERSONAL = { id: "org_u1", slug: "u1", kind: "personal" as const, name: "Personal workspace" };
const BUSINESS = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };
const USER = { id: "u1", email: "user@example.com", role: "user" };

// EBATT-899 (BS_S5): a waived branded site offers no Credits menuitem.
const WAIVED_BRAND: TenantBrand = {
  tenantId: "ra-bs-ui",
  displayName: "RA BS UI",
  productName: "RA BS UI",
  logoUrl: null,
  primaryColorHex: null,
  settings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};

const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const orgsBody = (orgs: unknown[]) => ({ success: true, result: { orgs } });

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openMenu(): void {
  fireEvent.click(screen.getByRole("button", { name: /account menu/i }));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("AccountMenu organisation entry (EBATT-669 Sprint 6)", () => {
  it("shows no Organisation link and no Acting as group for a personal-only list", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([{ org: PERSONAL, role: "owner", acting: true }])));
    render(<AccountMenu user={USER} />);

    openMenu();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await settle();

    expect(screen.queryByRole("menuitem", { name: "Organisation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Acting as" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Credits" })).toBeInTheDocument();
  });

  it("shows the /org link and the two-option switcher for a business membership", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([
      { org: PERSONAL, role: "owner", acting: true },
      { org: BUSINESS, role: "member", acting: false },
    ])));
    render(<AccountMenu user={USER} />);

    openMenu();

    const link = await screen.findByRole("menuitem", { name: "Organisation" });
    expect(link).toHaveAttribute("href", "/org");
    const group = screen.getByRole("group", { name: "Acting as" });
    expect(group).toHaveTextContent("Acting as");
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(2);
  });

  it("shows neither on a rejected fetch and keeps Credits and Sign out", async () => {
    mockFetch.mockRejectedValue(new Error("offline"));
    render(<AccountMenu user={USER} />);

    openMenu();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await settle();

    expect(screen.queryByRole("menuitem", { name: "Organisation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Acting as" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Credits" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
  });

  it("T2-3: a waived provider renders no Credits menuitem and keeps Sign out", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([{ org: PERSONAL, role: "owner", acting: true }])));
    render(
      <TenantBrandProvider brand={WAIVED_BRAND}>
        <AccountMenu user={USER} />
      </TenantBrandProvider>,
    );

    openMenu();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await settle();

    expect(screen.queryByRole("menuitem", { name: "Credits" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
  });

  it("T2-4: no provider keeps the Credits menuitem", async () => {
    mockFetch.mockResolvedValue(okJson(orgsBody([{ org: PERSONAL, role: "owner", acting: true }])));
    render(<AccountMenu user={USER} />);

    openMenu();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    await settle();

    expect(screen.getByRole("menuitem", { name: "Credits" })).toBeInTheDocument();
  });
});
