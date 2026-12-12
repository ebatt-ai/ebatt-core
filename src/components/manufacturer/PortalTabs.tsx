"use client";

import React from "react";

export type PortalTab = "rfqs" | "transmittals" | "rfis" | "statements";
export interface PortalTabEntry { value: PortalTab; label: string }

/** The three tabs every vendor sees; the portal appends `statements` only while the switch is on. */
export const PORTAL_TABS: readonly PortalTabEntry[] = [
  { value: "rfqs", label: "RFQs" },
  { value: "transmittals", label: "Transmittals" },
  { value: "rfis", label: "RFIs" },
];

export function portalTabsFor(statementsEnabled: boolean): readonly PortalTabEntry[] {
  return statementsEnabled ? [...PORTAL_TABS, { value: "statements", label: "Statements" }] : PORTAL_TABS;
}

export function PortalTabs(props: {
  tabs: readonly PortalTabEntry[];
  active: PortalTab;
  onSelect: (tab: PortalTab) => void;
}): React.ReactElement {
  return (
    <div className="flex gap-1 mb-6 border-b border-slate-700 pb-2">
      {props.tabs.map((tab) => (
        <button key={tab.value} onClick={() => props.onSelect(tab.value)}
          className={`px-4 py-2 text-sm font-medium rounded-t-md transition-colors ${
            props.active === tab.value
              ? "bg-slate-800 text-white border border-slate-700 border-b-transparent -mb-[3px]"
              : "text-slate-400 hover:text-slate-300"
          }`}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}
