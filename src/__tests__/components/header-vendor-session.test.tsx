// @vitest-environment jsdom
/**
 * EBATT-775 (walkthrough Q8): the site header reads the vendor (manufacturer portal) session on
 * /manufacturer and /manufacturer/*, names a signed-in vendor, and shows the buyer "Sign in" /
 * "Sign up" there only once the vendor check says no vendor is signed in. Off the portal the header
 * makes no vendor request and behaves as before. Cases 2-9 run for both CosmicHeader and LegacyHeader.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

type MockAuthShape = {
  state: "loading" | "unauthenticated" | "forbidden" | "ready";
  isAdmin: boolean;
  user: { id: string; email: string; role: string } | null;
};

const SIGNED_OUT_BUYER: MockAuthShape = { state: "unauthenticated", isAdmin: false, user: null };
const SIGNED_IN_BUYER: MockAuthShape = {
  state: "forbidden",
  isAdmin: false,
  user: { id: "u1", email: "buyer@example.com", role: "user" },
};

let mockPathname: string | null = "/";
let mockAuth: MockAuthShape = SIGNED_OUT_BUYER;

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => mockAuth,
}));

vi.mock("lucide-react", () => {
  const stub = (name: string) => (props: Record<string, unknown>) =>
    React.createElement("svg", { "data-testid": `icon-${name}`, ...props });
  return { Menu: stub("Menu"), X: stub("X") };
});

vi.mock("@/components/shared/OfflineIndicator", () => ({
  default: () => React.createElement("div", { "data-testid": "offline-indicator" }),
}));

vi.mock("@/components/layout/ProjectNavChip", () => ({
  default: () => React.createElement("div", { "data-testid": "project-nav-chip" }),
}));

vi.mock("@/components/layout/AccountMenu", () => ({
  default: () => React.createElement("div", { "data-testid": "account-menu" }),
}));

import CosmicHeader from "@/components/layout/CosmicHeader";
import LegacyHeader from "@/components/layout/LegacyHeader";
import { isVendorPortalPath } from "@/components/layout/VendorHeaderIdentity";

const MFR_CHECK = "/api/v1/manufacturer/auth/check";
const PORTAL = "/manufacturer/portal";
const VENDOR_EMAIL = "v@vendor.example";
const IDENTITY = "vendor-header-identity";

type FetchImpl = (_input: RequestInfo | URL, _init?: RequestInit) => Promise<Response>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const vendorSignedIn = (): Response =>
  jsonResponse(200, { authenticated: true, manufacturer: { id: 1, userId: "x", email: VENDOR_EMAIL, role: "admin" } });
const vendorSignedOut = (): Response => jsonResponse(401, { authenticated: false });

let fetchMock: ReturnType<typeof vi.fn<FetchImpl>>;

function mockFetch(impl: FetchImpl): void {
  fetchMock = vi.fn<FetchImpl>(impl);
  vi.spyOn(globalThis, "fetch").mockImplementation(fetchMock);
}

function mfrCheckCalls(): number {
  return fetchMock.mock.calls.filter(([input]) => String(input) === MFR_CHECK).length;
}

function signInLink(): HTMLElement | null {
  return screen.queryByRole("link", { name: "Sign in" });
}

function signUpLink(): HTMLElement | null {
  return screen.queryByRole("link", { name: "Sign up" });
}

/** Lets pending promise callbacks (fetch, res.json) run and their state updates flush. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  mockPathname = "/";
  mockAuth = SIGNED_OUT_BUYER;
  mockFetch(async () => vendorSignedOut());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("isVendorPortalPath", () => {
  it("should match /manufacturer and every /manufacturer/* path", () => {
    for (const p of ["/manufacturer", "/manufacturer/portal", "/manufacturer/portal/rfq/abc", "/manufacturer/login"]) {
      expect(isVendorPortalPath(p)).toBe(true);
    }
  });

  it("should not match /manufacturers, other paths or a null pathname", () => {
    for (const p of ["/manufacturers", "/", "/quotes", null]) {
      expect(isVendorPortalPath(p)).toBe(false);
    }
  });
});

describe.each([
  ["CosmicHeader", CosmicHeader, "Open menu"],
  ["LegacyHeader", LegacyHeader, "Toggle mobile menu"],
] as const)("%s — vendor session (EBATT-775)", (_name, Header, menuButton) => {
  it("should show the vendor identity and hide Sign in / Sign up on the portal when a vendor is signed in", async () => {
    mockPathname = PORTAL;
    mockFetch(async () => vendorSignedIn());
    render(<Header />);

    const identity = await screen.findByTestId(IDENTITY);
    expect(identity).toHaveTextContent(VENDOR_EMAIL);
    expect(identity).toHaveTextContent("Vendor");
    expect(identity).toHaveAttribute("href", PORTAL);
    await settle();
    expect(signInLink()).toBeNull();
    expect(signUpLink()).toBeNull();
  });

  it("should show Sign in and Sign up on the portal when the vendor check returns 401", async () => {
    mockPathname = PORTAL;
    render(<Header />);

    expect(await screen.findByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/auth/signup");
    expect(screen.queryByTestId(IDENTITY)).toBeNull();
  });

  it("should show neither the buyer links nor the identity while the vendor check is pending", async () => {
    mockPathname = PORTAL;
    mockFetch(() => new Promise<Response>(() => {}));
    render(<Header />);
    await settle();

    expect(mfrCheckCalls()).toBe(1);
    expect(signInLink()).toBeNull();
    expect(signUpLink()).toBeNull();
    expect(screen.queryByTestId(IDENTITY)).toBeNull();
  });

  it("should show Sign in and Sign up off the portal without asking the vendor check", async () => {
    mockPathname = "/quotes";
    render(<Header />);
    await settle();

    expect(signInLink()).toBeInTheDocument();
    expect(signUpLink()).toBeInTheDocument();
    expect(mfrCheckCalls()).toBe(0);
  });

  it("should show the identity in the mobile drawer without Sign in / Sign up, and close the drawer on click", async () => {
    mockPathname = PORTAL;
    mockFetch(async () => vendorSignedIn());
    render(<Header />);
    await screen.findByTestId(IDENTITY);
    await settle();

    fireEvent.click(screen.getByRole("button", { name: menuButton }));
    const identities = screen.getAllByTestId(IDENTITY);
    expect(identities).toHaveLength(2);
    const drawerIdentity = identities[1];
    const drawer = (drawerIdentity.closest("#mobile-menu") ?? drawerIdentity.parentElement) as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(drawerIdentity).toHaveTextContent(VENDOR_EMAIL);
    expect(within(drawer).queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(within(drawer).queryByRole("link", { name: "Sign up" })).toBeNull();

    fireEvent.click(drawerIdentity);
    expect(screen.getAllByTestId(IDENTITY)).toHaveLength(1);
    expect(document.querySelector("#mobile-menu")).toBeNull();
  });

  it("should re-check the vendor session on a portal pathname change and drop the identity after log out", async () => {
    mockPathname = PORTAL;
    let call = 0;
    mockFetch(async () => (++call === 1 ? vendorSignedIn() : vendorSignedOut()));
    const { rerender } = render(<Header />);
    await screen.findByTestId(IDENTITY);

    mockPathname = "/manufacturer/login";
    rerender(<Header />);

    await waitFor(() => expect(screen.queryByTestId(IDENTITY)).toBeNull());
    expect(mfrCheckCalls()).toBe(2);
    expect(signInLink()).toBeInTheDocument();
  });

  it("should render the account menu and the identity on the portal when both sessions are present", async () => {
    mockPathname = PORTAL;
    mockAuth = SIGNED_IN_BUYER;
    mockFetch(async () => vendorSignedIn());
    render(<Header />);

    await screen.findByTestId(IDENTITY);
    expect(screen.getByTestId("account-menu")).toBeInTheDocument();
    expect(signInLink()).toBeNull();
  });

  it("should render only the account menu off the portal when both sessions are present", async () => {
    mockPathname = "/quotes";
    mockAuth = SIGNED_IN_BUYER;
    mockFetch(async () => vendorSignedIn());
    render(<Header />);
    await settle();

    expect(screen.getByTestId("account-menu")).toBeInTheDocument();
    expect(screen.queryByTestId(IDENTITY)).toBeNull();
    expect(mfrCheckCalls()).toBe(0);
  });

  it("should treat a 200 body without an email as signed out", async () => {
    mockPathname = PORTAL;
    mockFetch(async () => jsonResponse(200, { authenticated: true, manufacturer: {} }));
    render(<Header />);

    expect(await screen.findByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByTestId(IDENTITY)).toBeNull();
  });

  it("should treat a failed vendor check as signed out", async () => {
    mockPathname = PORTAL;
    mockFetch(async () => {
      throw new TypeError("network");
    });
    render(<Header />);

    expect(await screen.findByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByTestId(IDENTITY)).toBeNull();
  });
});

describe("desktop Sign in markup is unchanged for buyers", () => {
  it.each([
    ["CosmicHeader", CosmicHeader, "text-ink-2 hover:text-ink px-3 py-2 text-sm font-medium transition-colors duration-200"],
    [
      "LegacyHeader",
      LegacyHeader,
      "text-slate-200 hover:text-blue-300 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors duration-200 text-sm font-medium",
    ],
  ] as const)("%s should keep the pre-EBATT-775 class on the desktop Sign in link", async (_name, Header, expected) => {
    mockPathname = "/quotes";
    render(<Header />);
    await settle();

    expect(screen.getByRole("link", { name: "Sign in" }).className).toBe(expected);
  });
});
