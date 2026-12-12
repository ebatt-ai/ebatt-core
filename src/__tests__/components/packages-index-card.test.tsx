// @vitest-environment jsdom
/**
 * Unit tests for PackagesIndexCard (EBATT-211 Phase 2).
 * Verifies link count, href targets, sort order, and empty state.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PackagesIndexCard from "@/components/projects/PackagesIndexCard";
import type { DesignPackage } from "@/lib/design-package/types";

function makePkg(overrides: Partial<DesignPackage>): DesignPackage {
  return {
    id: "pkg-a",
    projectId: "proj-1",
    workflowId: "wf-a",
    purchaseId: null,
    packageType: "TECHNICAL_DOCS",
    status: "COMPLETE",
    docCountExpected: 2,
    docCountGenerated: 2,
    createdBy: "user-abc",
    createdAt: 1_700_000_000,
    completedAt: 1_700_000_100,
    errorMessage: null,
    ...overrides,
  };
}

describe("PackagesIndexCard (EBATT-211 Phase 2)", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders one link per package with /design-packages/<id> href", () => {
    const packages = [
      makePkg({ id: "pkg-1", createdAt: 1_700_000_300 }),
      makePkg({ id: "pkg-2", createdAt: 1_700_000_200 }),
      makePkg({ id: "pkg-3", createdAt: 1_700_000_100 }),
    ];
    render(<PackagesIndexCard projectId="proj-1" packages={packages} />);

    const region = screen.getByTestId("packages-index-card");
    const links = within(region).getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute("href", "/design-packages/pkg-1");
    expect(links[1]).toHaveAttribute("href", "/design-packages/pkg-2");
    expect(links[2]).toHaveAttribute("href", "/design-packages/pkg-3");
  });

  it("preserves incoming order (newest-first is the caller's responsibility)", () => {
    // getPackagesByProject returns ORDER BY created_at DESC — the card must not re-sort.
    const packages = [
      makePkg({ id: "pkg-newest", createdAt: 1_700_000_300 }),
      makePkg({ id: "pkg-mid", createdAt: 1_700_000_200 }),
      makePkg({ id: "pkg-oldest", createdAt: 1_700_000_100 }),
    ];
    render(<PackagesIndexCard projectId="proj-1" packages={packages} />);
    const links = within(screen.getByTestId("packages-index-card")).getAllByRole("link");
    const hrefs = links.map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual([
      "/design-packages/pkg-newest",
      "/design-packages/pkg-mid",
      "/design-packages/pkg-oldest",
    ]);
  });

  it("caps the rendered list at 10 packages", () => {
    const packages = Array.from({ length: 15 }, (_, i) =>
      makePkg({ id: `pkg-${i}`, createdAt: 1_700_000_000 + i }),
    );
    render(<PackagesIndexCard projectId="proj-1" packages={packages} />);
    const links = within(screen.getByTestId("packages-index-card")).getAllByRole("link");
    expect(links).toHaveLength(10);
  });

  it("renders an empty state with no link when there are no packages (EBATT-551)", () => {
    render(<PackagesIndexCard projectId="proj-xyz" packages={[]} />);
    expect(screen.getByText(/No design packages yet/i)).toBeInTheDocument();
    expect(within(screen.getByTestId("packages-index-card")).queryAllByRole("link")).toHaveLength(0);
  });
});
