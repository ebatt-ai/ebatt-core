"use client";

/**
 * PackageUpgradeButton — EBATT-215 Sprint 6 Phase 6.1.
 *
 * Entry-point for the shared PackageUpgradeModal on `/projects/[id]`. Gating
 * rules (plan §3.2 S6-1, S6-2, S6-3):
 *   - `upgradableCount === 0`        → not rendered at all.
 *   - `creditsRemaining < 3`         → rendered disabled with tooltip.
 *   - otherwise                       → rendered enabled; opens modal on click.
 */
import React, { useState } from "react";
import { PackageUpgradeModal } from "./PackageUpgradeModal";
import { useTenantBrand } from "@/components/layout/TenantBrandProvider";
import { siteSettingsOf } from "@/lib/tenant/site-settings";

interface Props {
  projectId: string;
  upgradableCount: number;
  creditsRemaining: number;
  onUpgraded?: () => void;
}

export function PackageUpgradeButton({
  projectId,
  upgradableCount,
  creditsRemaining,
  onUpgraded,
}: Props): React.ReactElement | null {
  const [open, setOpen] = useState(false);
  // EBATT-899 (BS-UI): on a waived site the upgrade is free, so the balance gate never applies.
  const waived = siteSettingsOf(useTenantBrand()).creditsWaived;

  if (upgradableCount === 0) return null;

  const insufficient = !waived && creditsRemaining < 3;
  const label = waived
    ? `Upgrade ${upgradableCount} draft${upgradableCount === 1 ? "" : "s"} to Pro — No charge on this site`
    : `Upgrade ${upgradableCount} draft${upgradableCount === 1 ? "" : "s"} to Pro — 3 credits`;

  return (
    <>
      {insufficient ? (
        <>
          <button
            type="button"
            data-testid="package-upgrade-button"
            disabled
            aria-describedby="upgrade-tooltip"
            className="text-xs px-2 py-1 rounded border border-purple-500/40 text-purple-400/70 cursor-not-allowed"
          >
            {label}
          </button>
          <span id="upgrade-tooltip" className="sr-only">
            You need 3 credits to upgrade. Current balance: {creditsRemaining}.
          </span>
        </>
      ) : (
        <button
          type="button"
          data-testid="package-upgrade-button"
          onClick={() => setOpen(true)}
          className="text-xs px-2 py-1 rounded border border-purple-500/60 bg-purple-600/30 text-purple-200 hover:bg-purple-600/50 transition-colors"
        >
          {label}
        </button>
      )}
      <PackageUpgradeModal
        open={open}
        onClose={() => setOpen(false)}
        activeProjectId={projectId}
        creditsRemaining={creditsRemaining}
        onSuccess={onUpgraded}
      />
    </>
  );
}
