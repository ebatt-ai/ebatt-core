// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- mocks ---

vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({ ok: vi.fn(), warn: vi.fn(), fault: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock("@/components/ui/Modal", () => ({
  Modal: ({
    open,
    onClose,
    ariaLabelledBy,
    children,
  }: {
    open: boolean;
    onClose: () => void;
    ariaLabelledBy?: string;
    children: React.ReactNode;
  }) => {
    if (!open) return null;
    return (
      <div role="dialog" aria-labelledby={ariaLabelledBy} data-testid="modal">
        <button onClick={onClose} aria-label="Close">
          ×
        </button>
        {children}
      </div>
    );
  },
}));

vi.mock("@/components/purchase/CreditPackSelector", () => ({
  CreditPackSelector: () => <div data-testid="credit-pack-selector" />,
}));

// --- component under test ---

import { TierSelectionModal } from "@/components/tools/TierSelectionModal";
import { TenantBrandProvider } from "@/components/layout/TenantBrandProvider";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";
import type { ComponentProps } from "react";
import { useState } from "react";

type Props = ComponentProps<typeof TierSelectionModal>;

const baseTiers: Props["availableTiers"] = [
  {
    id: "draft",
    name: "Draft Report",
    description: "Watermarked review copy",
    cost: 0,
    watermarked: true,
  },
  {
    id: "submission",
    name: "Submission Report",
    description: "Professional copy",
    cost: 1,
    watermarked: false,
  },
];

const baseUser: NonNullable<Props["user"]> = {
  id: "u1",
  email: "test@example.com",
  firstName: "Alice",
};

function makeProps(overrides: Partial<Props> = {}): Props {
  return {
    isOpen: true,
    onClose: vi.fn(),
    isAuthenticated: true,
    user: baseUser,
    creditBalance: 5,
    creditLoading: false,
    calculatorType: "ieee485",
    fileName: "report.pdf",
    availableTiers: baseTiers,
    selectedTier: baseTiers[0],
    onTierSelect: vi.fn(),
    onConfirmDownload: vi.fn(),
    onAuthenticationRequired: vi.fn(),
    isGenerating: false,
    error: null,
    ...overrides,
  };
}

afterEach(cleanup);

/** EBATT-899: the provider the root layout mounts for a branded tenant. */
function brandWith(settings: Partial<SiteSettings>): TenantBrand {
  return {
    tenantId: "ra-bs-ui",
    displayName: "RA BS UI",
    logoUrl: null,
    primaryColorHex: null,
    productName: "RA BS UI",
    settings: { ...DEFAULT_SITE_SETTINGS, ...settings },
  };
}

const WAIVED: Partial<SiteSettings> = { creditsWaived: true };
const NOT_WAIVED: Partial<SiteSettings> = { creditsWaived: false };

function withProvider(settings: Partial<SiteSettings>, element: React.ReactElement): React.ReactElement {
  return <TenantBrandProvider brand={brandWith(settings)}>{element}</TenantBrandProvider>;
}

/** Feeds the modal's own selectedTier/onTierSelect so a card click can select a tier. */
function StatefulModal(props: Props): React.ReactElement {
  const [tier, setTier] = useState(props.selectedTier);
  return <TierSelectionModal {...props} selectedTier={tier} onTierSelect={setTier} />;
}

describe("TierSelectionModal — isOpen/onClose API", () => {
  it("renders nothing when isOpen=false", () => {
    render(<TierSelectionModal {...makeProps({ isOpen: false })} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders modal when isOpen=true", () => {
    render(<TierSelectionModal {...makeProps()} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("calls onClose when Cancel button is clicked (not generating)", () => {
    const onClose = vi.fn();
    render(<TierSelectionModal {...makeProps({ onClose })} />);
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not call onClose via Modal close handler when isGenerating=true", () => {
    const onClose = vi.fn();
    render(<TierSelectionModal {...makeProps({ onClose, isGenerating: true })} />);
    // The modal's own close button delegates to the guarded onClose prop (no-op when generating)
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Cancel button is disabled when isGenerating=true", () => {
    render(<TierSelectionModal {...makeProps({ isGenerating: true })} />);
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled();
  });
});

describe("TierSelectionModal — auth-required vs main view branching", () => {
  it("shows auth view when isAuthenticated=false", () => {
    render(
      <TierSelectionModal {...makeProps({ isAuthenticated: false, user: undefined })} />,
    );
    expect(screen.getByText(/authentication required/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("shows main view when isAuthenticated=true", () => {
    render(<TierSelectionModal {...makeProps()} />);
    expect(screen.getByText(/download ieee 485/i)).toBeInTheDocument();
    expect(screen.queryByText(/authentication required/i)).not.toBeInTheDocument();
  });

  it("calls onAuthenticationRequired when Sign In button is clicked", () => {
    const onAuthenticationRequired = vi.fn();
    render(
      <TierSelectionModal
        {...makeProps({ isAuthenticated: false, user: undefined, onAuthenticationRequired })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(onAuthenticationRequired).toHaveBeenCalledTimes(1);
  });
});

describe("TierSelectionModal — Modal delegate behavior", () => {
  it("passes ariaLabelledBy matching auth h2 id when not authenticated", () => {
    render(
      <TierSelectionModal {...makeProps({ isAuthenticated: false, user: undefined })} />,
    );
    const dialog = screen.getByRole("dialog");
    const labelId = dialog.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    const heading = document.getElementById(labelId!);
    expect(heading).not.toBeNull();
    expect(heading!.textContent).toMatch(/authentication required/i);
  });

  it("passes ariaLabelledBy matching main h2 id when authenticated", () => {
    render(<TierSelectionModal {...makeProps()} />);
    const dialog = screen.getByRole("dialog");
    const labelId = dialog.getAttribute("aria-labelledby");
    expect(labelId).toBeTruthy();
    const heading = document.getElementById(labelId!);
    expect(heading).not.toBeNull();
    expect(heading!.textContent).toMatch(/download.*report/i);
  });
});

describe("TierSelectionModal — EBATT-899 waived site", () => {
  it("T1-1: a waived provider at 0 credits shows S-14 and no purchase affordance", () => {
    render(withProvider(WAIVED, <StatefulModal {...makeProps({ creditBalance: 0 })} />));
    expect(screen.getByText("No charge on this site")).toBeInTheDocument();
    expect(screen.queryByText(/Costs 1 Credit/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Buy Credits — from \$49/)).not.toBeInTheDocument();
    expect(screen.queryByText("Buy More Credits")).not.toBeInTheDocument();
    expect(screen.queryByTestId("credit-pack-selector")).not.toBeInTheDocument();
  });

  it("T1-2: selecting Submission Report at 0 credits enables Download Report", () => {
    render(withProvider(WAIVED, <StatefulModal {...makeProps({ creditBalance: 0 })} />));
    fireEvent.click(screen.getByText("Submission Report"));
    expect(screen.getByRole("button", { name: /download report/i })).toBeEnabled();
  });

  it("T1-3: with no provider the modal keeps today's cost label, buy button and disabled download", () => {
    render(
      <TierSelectionModal
        {...makeProps({ creditBalance: 0, selectedTier: baseTiers[1] })}
      />,
    );
    expect(screen.getByText("Costs 1 Credit")).toBeInTheDocument();
    expect(screen.getByText(/Buy Credits — from \$49/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download report/i })).toBeDisabled();
  });

  it("T1-4: a provider with creditsWaived=false is unchanged at 0 credits", () => {
    render(
      withProvider(
        NOT_WAIVED,
        <TierSelectionModal {...makeProps({ creditBalance: 0, selectedTier: baseTiers[1] })} />,
      ),
    );
    expect(screen.getByText("Costs 1 Credit")).toBeInTheDocument();
    expect(screen.getByText(/Buy Credits — from \$49/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download report/i })).toBeDisabled();
  });
});
