// @vitest-environment jsdom
/**
 * Tests for EBATT-215 Sprint 6 — PackageUpgradeButton + PackageUpgradeModal
 * + DocumentsCard per-row regenerate action.
 *
 * Six assertions per plan §3.2:
 *   S6-1 button renders active when upgradableCount > 0 and credits >= 3
 *   S6-2 insufficient credits → disabled button with tooltip mentioning "3 credits"
 *   S6-3 no upgradable → button not rendered
 *   S6-4 happy-path flow → modal progresses to success with ZIP link + regen notice
 *   S6-5 upgrade error → error banner + retry visible
 *   S6-6 DocumentsCard renders per-row "Regenerate (free · N days left)" for
 *        S3 rows when regenerationWindow.within is true
 *   EBATT-690 (#1870): a 201 with a null ZIP link shows the saved-revisions
 *        sentence in place of the download link, with no Retry button.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// ----- Module mocks (declared before imports of components under test) -----

vi.mock("@react-pdf/renderer", () => ({
  Document: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Page: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Text: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  View: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Image: () => null,
  PDFDownloadLink: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Svg: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  G: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Line: () => null,
  Rect: () => null,
  Circle: () => null,
  Path: () => null,
  Polygon: () => null,
  Polyline: () => null,
  StyleSheet: { create: (s: unknown) => s },
  Font: { register: () => undefined },
  pdf: () => ({
    toBlob: () =>
      Promise.resolve(new Blob(["%PDF-1.4 stub"], { type: "application/pdf" })),
  }),
}));

// DocumentsCard mounts RevisionHistoryPanel on drawer open; keep it inert.
vi.mock("@/components/documents/RevisionHistoryPanel", () => ({
  default: () => <div data-testid="stub-revision-panel" />,
}));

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

import { PackageUpgradeButton } from "@/components/packages/PackageUpgradeButton";
import DocumentsCard from "@/components/projects/DocumentsCard";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";
import type { DocumentsCardRow } from "@/lib/doc-register/queries";

// EBATT-899 (BS-UI): a waived branded site shows S-14 and no purchase path.
const WAIVED_BRAND: TenantBrand = {
  tenantId: "ra-bs-ui",
  displayName: "RA BS UI",
  productName: "RA BS UI",
  logoUrl: null,
  primaryColorHex: null,
  settings: { ...DEFAULT_SITE_SETTINGS, creditsWaived: true },
};

/** Renders the upgrade entry point inside a waived tenant provider. */
function renderWaivedButton(creditsRemaining = 0): void {
  render(
    <TenantBrandProvider brand={WAIVED_BRAND}>
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={creditsRemaining}
      />
    </TenantBrandProvider>,
  );
}

const draftRows = [
  {
    id: "doc-1",
    currentStatus: "S0",
    docType: "IEEE485",
    docNumber: "PRJ-ABC-IEEE485-001",
    title: "Sizing",
  },
  {
    id: "doc-2",
    currentStatus: "S1",
    docType: "FLOOR",
    docNumber: "PRJ-ABC-FLOOR-001",
    title: "Floor plan",
  },
];

function installFetchMock(opts: {
  upgradeStatus?: number;
  upgradeError?: boolean;
  zipUnavailable?: boolean;
  /** EBATT-719: the project's selected catalogue battery id (default stays "bat-1"). */
  batteryId?: string | null;
  /** EBATT-719: override the draft list (default stays the IEEE485+FLOOR pair). */
  drafts?: typeof draftRows;
} = {}): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    if (url.includes("/api/v1/projects/")) {
      return new Response(
        JSON.stringify({
          success: true,
          result: {
            project: {
              id: "proj-1",
              name: "Test Project",
              chemistryPreference: "VRLA",
              systemVoltageV: 48,
              backupTimeMinutes: 60,
              selectedBattery: { batteryId: opts.batteryId ?? "bat-1" },
              ieee485Result: null,
              h2VentResult: null,
              roomDimensions: { lengthM: 5, widthM: 4, heightM: 3 },
              cabinetPlacements: [],
              layoutArtifacts: {},
              hybridSelectedDesign: null,
              selectedQuoteId: null,
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    // EBATT-719: the browser-side review-status read (GET /api/v1/batteries/{id}).
    if (url.includes("/api/v1/batteries/")) {
      return new Response(
        JSON.stringify({ success: true, result: { battery: { review_status: "unreviewed" } } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/v1/doc-register?projectId")) {
      const documents = opts.drafts ?? draftRows;
      return new Response(
        JSON.stringify({
          success: true,
          result: { documents, count: documents.length },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/api/v1/packages/upgrade")) {
      if (opts.upgradeError) {
        return new Response(
          JSON.stringify({
            success: false,
            error: { code: "internal_error", message: "Upgrade backend exploded" },
          }),
          { status: opts.upgradeStatus ?? 500, headers: { "Content-Type": "application/json" } },
        );
      }
      // Credit-gate (#311): bare { upgradeStatus: 402 } (no upgradeError) returns the
      // real 402 contract so the modal hits the res.status === 402 path (L184) and
      // flips to the inline insufficient_credits state rather than the generic error path.
      if (opts.upgradeStatus === 402) {
        return new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "validation_error",
              message: "Insufficient credits for package upgrade",
            },
          }),
          { status: 402, headers: { "Content-Type": "application/json" } },
        );
      }
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      expect(body.projectId).toBe("proj-1");
      expect(Array.isArray(body.items)).toBe(true);
      return new Response(
        JSON.stringify({
          success: true,
          result: {
            purchaseId: 42,
            creditsDeducted: 3,
            items: [
              {
                docRegisterId: "doc-1",
                versionId: "ver-1",
                revisionLetter: "B",
                docNumber: "PRJ-ABC-IEEE485-001",
                sha256: "x".repeat(64),
              },
              {
                docRegisterId: "doc-2",
                versionId: "ver-2",
                revisionLetter: "B",
                docNumber: "PRJ-ABC-FLOOR-001",
                sha256: "y".repeat(64),
              },
            ],
            zipDownloadUrl: opts.zipUnavailable
              ? null
              : "/api/v1/packages/42/download?token=abc",
            zipDownloadToken: opts.zipUnavailable ? null : "abc",
            regenerationExpiresAt: "2026-05-22T00:00:00Z",
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response("not found", { status: 404 });
  });
  global.fetch = fetchMock as typeof global.fetch;
  return fetchMock;
}

function batteryCalls(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls
    .map((c) => String(c[0] instanceof URL ? (c[0] as URL).toString() : c[0]))
    .filter((url) => url.includes("/api/v1/batteries/"));
}

function upgradeCalls(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls
    .map((c) => String(c[0] instanceof URL ? (c[0] as URL).toString() : c[0]))
    .filter((url) => url.includes("/api/v1/packages/upgrade"));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PackageUpgradeButton — gating", () => {
  // S6-1
  it("button renders active when upgradableCount > 0 and credits >= 3", () => {
    installFetchMock();
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    const btn = screen.getByTestId("package-upgrade-button");
    expect(btn).toBeInTheDocument();
    expect(btn).not.toBeDisabled();
    expect(btn.textContent).toMatch(/Upgrade 2 drafts to Pro — 3 credits/);
  });

  // S6-2
  it("insufficient credits state — button disabled with tooltip mentioning 3 credits", () => {
    installFetchMock();
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={1}
      />,
    );
    const btn = screen.getByTestId("package-upgrade-button");
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-describedby", "upgrade-tooltip");
    const tooltip = document.getElementById("upgrade-tooltip");
    expect(tooltip?.textContent).toMatch(/3 credits/);
  });

  // S6-3
  it("no upgradable hides button", () => {
    installFetchMock();
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={0}
        creditsRemaining={5}
      />,
    );
    expect(screen.queryByTestId("package-upgrade-button")).not.toBeInTheDocument();
  });
});

describe("PackageUpgradeButton — waived site (EBATT-899)", () => {
  // T2-13
  it("waived provider renders the button enabled at 0 credits with the S-14 label", () => {
    installFetchMock();
    renderWaivedButton(0);
    const btn = screen.getByTestId("package-upgrade-button");
    expect(btn).toBeInTheDocument();
    expect(btn).not.toBeDisabled();
    expect(btn.textContent).toBe("Upgrade 2 drafts to Pro — No charge on this site");
  });

  // T2-14
  it("no provider keeps the disabled 0-credit state and the 3 credits tooltip", () => {
    installFetchMock();
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={0}
      />,
    );
    const btn = screen.getByTestId("package-upgrade-button");
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-describedby", "upgrade-tooltip");
    expect(btn.textContent).toMatch(/3 credits/);
    expect(document.getElementById("upgrade-tooltip")?.textContent).toMatch(/3 credits/);
  });
});

describe("PackageUpgradeModal — waived site (EBATT-899)", () => {
  // T3-1
  it("waived provider opens the modal at 0 credits with S-14 and no price or Buy Credits link", () => {
    installFetchMock();
    renderWaivedButton(0);
    fireEvent.click(screen.getByTestId("package-upgrade-button"));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("No charge on this site");
    expect(dialog).not.toHaveTextContent("3 credits");
    expect(screen.queryByRole("link", { name: /Buy Credits/i })).not.toBeInTheDocument();
  });

  // T3-2
  it("clicking the waived upgrade reaches the upgrade POST without a client balance refusal", async () => {
    const fetchMock = installFetchMock();
    renderWaivedButton(0);
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — No charge on this site/ }));

    await waitFor(() => expect(upgradeCalls(fetchMock)).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // T3-3
  it("a waived 402 shows the existing need-3-credits alert with no Buy Credits link", async () => {
    installFetchMock({ upgradeStatus: 402 });
    renderWaivedButton(0);
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — No charge on this site/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/need 3 credits/i);
    });
    expect(screen.queryByRole("link", { name: /Buy Credits/i })).not.toBeInTheDocument();
  });

  // T3-4
  it("no provider keeps today's init copy, 3-credit button and 402 Buy Credits link", async () => {
    installFetchMock({ upgradeStatus: 402 });
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    fireEvent.click(screen.getByTestId("package-upgrade-button"));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Upgrade all project drafts to Pro (S3) for 3 credits");
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/need 3 credits/i);
    });
    expect(screen.getByRole("link", { name: /Buy Credits/i })).toHaveAttribute(
      "href",
      "/credits?reason=package_upgrade",
    );
  });
});

describe("PackageUpgradeModal — flows", () => {
  // S6-4
  it("happy-path flow — click opens modal, upload, success with ZIP link + regeneration notice", async () => {
    installFetchMock();
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    // Modal opens with init state
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    // Wait for success rendered
    await waitFor(() => {
      const matches = screen.queryAllByText(
        (_, node) => node?.textContent?.includes("Upgraded to Pro") === true,
      );
      expect(matches.length).toBeGreaterThan(0);
    });
    // Regeneration expiry info
    const regenMatches = screen.getAllByText(
      (_, node) =>
        node?.textContent?.includes("Regenerate free for 30 days") === true ||
        node?.textContent?.includes("2026-05-22") === true,
    );
    expect(regenMatches.length).toBeGreaterThan(0);
    // ZIP link
    const zipLink = screen.getByRole("link", { name: /Download Pro package ZIP/i });
    expect(zipLink).toHaveAttribute("href", expect.stringContaining("/api/v1/packages/42/download"));
  });

  // EBATT-690 (#1870): the server committed the upgrade but could not prepare the
  // ZIP (R2 put or token mint failed), so the 201 carries a null link pair.
  it("201 with a null ZIP link — saved sentence, no download link, no Retry", async () => {
    installFetchMock({ zipUnavailable: true });
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => {
      const matches = screen.queryAllByText(
        (_, node) => node?.textContent?.includes("Upgraded to Pro") === true,
      );
      expect(matches.length).toBeGreaterThan(0);
    });

    expect(screen.getByTestId("package-upgrade-zip-unavailable").textContent).toMatch(
      /Your Pro revisions are saved in this project's Documents/,
    );
    expect(
      screen.queryByRole("link", { name: /Download Pro package ZIP/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retry/ })).not.toBeInTheDocument();
  });

  // S6-5
  it("error state on non-2xx upgrade response — banner + retry", async () => {
    installFetchMock({ upgradeError: true, upgradeStatus: 500 });
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Upgrade backend exploded/);
    });
    expect(screen.getByRole("button", { name: /Retry/ })).toBeInTheDocument();
  });
});

describe("DocumentsCard — per-row regenerate action (EBATT-215 Sprint 6)", () => {
  // S6-6
  it("renders Regenerate (free · N days left) for S3 rows when window is active", () => {
    const rows: DocumentsCardRow[] = [
      {
        id: "doc-s3-1",
        docNumber: "PRJ-ABC-INSTALL-001",
        title: "Installation Checklist — Pro",
        docType: "INSTALL",
        originator: "USER",
        currentRev: 2,
        revisionLetter: "B",
        currentStatus: "S3",
        updatedAt: 1_700_000_000,
        latestVersionSha256: "a".repeat(64),
        latestVersionSealedExternally: 0,
      },
      {
        id: "doc-s0-1",
        docNumber: "PRJ-ABC-FLOOR-001",
        title: "Floor plan draft",
        docType: "FLOOR",
        originator: "USER",
        currentRev: 1,
        revisionLetter: "A",
        currentStatus: "S0",
        updatedAt: 1_700_000_000,
        latestVersionSha256: "b".repeat(64),
        latestVersionSealedExternally: 0,
      },
      // EBATT-547: S3 but the resolver cannot supply IEEE485 template props → no Regenerate.
      {
        id: "doc-s3-2",
        docNumber: "PRJ-ABC-IEEE485-001",
        title: "IEEE 485 — Pro",
        docType: "IEEE485",
        originator: "USER",
        currentRev: 2,
        revisionLetter: "B",
        currentStatus: "S3",
        updatedAt: 1_700_000_000,
        latestVersionSha256: "c".repeat(64),
        latestVersionSealedExternally: 0,
      },
    ];
    render(
      <ToastProvider>
        <DocumentsCard
          projectId="proj-1"
          documents={rows}
          upgradableCount={0}
          regenerationWindow={{ within: true, daysRemaining: 22 }}
          creditsRemaining={0}
        />
      </ToastProvider>,
    );
    const regenBtn = screen.getByRole("button", {
      name: /Regenerate PRJ-ABC-INSTALL-001 — free, 22 days left/,
    });
    expect(regenBtn).toBeInTheDocument();
    expect(regenBtn.textContent).toMatch(/Regenerate \(free · 22 days left\)/);
    // S0 row should NOT have a regenerate action
    expect(
      screen.queryByRole("button", {
        name: /Regenerate PRJ-ABC-FLOOR-001/,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Regenerate PRJ-ABC-IEEE485-001/ }),
    ).not.toBeInTheDocument();
  });
});

describe("PackageUpgradeModal — credit gate (#311)", () => {
  // Pins the shipped inline behaviour: a server 402 (balance dropped between
  // render and POST) flips the modal to the inline insufficient_credits state
  // with a Buy Credits link and NO navigation — it never redirects to /credits.
  it("server 402 flips the modal to the inline insufficient_credits state, no redirect", async () => {
    installFetchMock({ upgradeStatus: 402 }); // 402 on the upgrade POST, no upgradeError
    const assignSpy = vi.fn();
    const originalLocation = window.location;
    // jsdom: stub navigation so we can assert it is NOT called (inline, never redirects).
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: assignSpy },
    });

    try {
      render(
        <PackageUpgradeButton
          projectId="proj-1"
          upgradableCount={2}
          creditsRemaining={5} // button enabled at render; 402 arrives from the server
        />,
      );
      fireEvent.click(screen.getByTestId("package-upgrade-button"));
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

      await waitFor(() => {
        expect(screen.getByRole("alert").textContent).toMatch(/need 3 credits/i);
      });

      const buy = screen.getByRole("link", { name: /Buy Credits/i });
      expect(buy).toHaveAttribute("href", "/credits?reason=package_upgrade");
      expect(assignSpy).not.toHaveBeenCalled(); // inline state, never redirects
      expect(screen.getByRole("dialog")).toBeInTheDocument(); // modal stays open
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});

/**
 * EBATT-719 Sprint 3 (spec test cases 16–18): the upgrade reads the selected
 * catalogue battery's review status once per batch, and only when a draft can
 * print the caveat (INSTALL/MAINT). The read precedes the render loop, so these
 * assertions do not depend on the stubbed @react-pdf primitives rendering an
 * INSTALL draft (E9 / S3-R4).
 */
describe("PackageUpgradeModal — battery review read (EBATT-719)", () => {
  it("reads the catalogue battery exactly once for a batch containing an INSTALL draft", async () => {
    const fetchMock = installFetchMock({
      batteryId: "812",
      drafts: [
        {
          id: "doc-install",
          currentStatus: "S0",
          docType: "INSTALL",
          docNumber: "PRJ-ABC-INSTALL-001",
          title: "Installation checklist",
        },
        draftRows[1],
      ],
    });
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    await waitFor(() => expect(batteryCalls(fetchMock)).toHaveLength(1));
    expect(batteryCalls(fetchMock)[0]).toBe("/api/v1/batteries/812");
  });

  it("makes no battery read for a batch with no INSTALL/MAINT draft even when the project names a catalogue battery", async () => {
    const fetchMock = installFetchMock({ batteryId: "812" });
    render(
      <PackageUpgradeButton
        projectId="proj-1"
        upgradableCount={2}
        creditsRemaining={5}
      />,
    );
    fireEvent.click(screen.getByTestId("package-upgrade-button"));
    fireEvent.click(screen.getByRole("button", { name: /Upgrade — 3 credits/ }));

    // Reaching the POST proves the read would already have happened (it precedes the loop).
    await waitFor(() => expect(upgradeCalls(fetchMock)).toHaveLength(1));
    expect(batteryCalls(fetchMock)).toHaveLength(0);
  });
});
