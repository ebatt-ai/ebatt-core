"use client";

/**
 * ToolActionFooter — Deterministic action buttons rendered below tool result cards.
 *
 * Unlike suggestNextActions (AI-driven, unreliable), these buttons always appear
 * after specific tool results. Fixes GitHub #12 (calculation tools), #15 (battery
 * recommendation tools), #16, #17.
 *
 * State: one-shot — all buttons disable after any click.
 */
import React, { useState, useCallback, useEffect } from "react";
import { useChatAction } from "../ChatActionContext";
import { getVariantClasses } from "./suggested-actions-card";
import { isNeedsConfirmation } from "@/lib/ai/tools/held-input-model-facing";
import type { SelectionCounts } from "@/lib/batteries/selection-schemas";

/**
 * EBATT-956 §5 — the ONE counts line for the recommendation card. New-shape
 * metadata states the four counts that add up (`qualified + excluded = checked`);
 * a pre-spec/KV-cached payload without them renders the exact legacy line, never
 * `undefined`.
 */
export function formatSelectionCounts(m: SelectionCounts): string {
  if (
    m.candidatesInRange === undefined ||
    m.candidatesChecked === undefined ||
    m.candidatesQualified === undefined ||
    m.candidatesExcluded === undefined
  ) {
    return `${m.candidatesEvaluated ?? 0} candidates evaluated, ${m.candidatesFiltered ?? 0} passed filters`;
  }
  return `${m.candidatesQualified} qualified, ${m.candidatesExcluded} excluded, ${m.candidatesChecked} checked (${m.candidatesInRange} in range)`;
}

/** SessionStorage key for AI chat → room layout bridge. */
const LAYOUT_PREFILL_KEY = "ebatt:layout-prefill";

interface FooterAction {
  id: string;
  label: string;
  message?: string;
  href?: string;
  variant?: "primary" | "secondary" | "outline";
}

/** Build room layout URL with query params from optimizeLayout args. */
function buildLayoutUrl(
  basePath: string,
  args: Record<string, unknown>,
  mmBattery: boolean,
): string {
  const room = args.room as Record<string, unknown> | undefined;
  const params = new URLSearchParams();

  if (room?.length) params.set("roomLength", String(room.length));
  if (room?.width) params.set("roomWidth", String(room.width));
  if (room?.height) params.set("roomHeight", String(room.height));

  const bw = args.batteryWidth as number | undefined;
  const bd = args.batteryDepth as number | undefined;
  const bh = args.batteryHeight as number | undefined;
  const scale = mmBattery ? 1000 : 1;

  if (bw) params.set("batteryWidth", String(Math.round(bw * scale)));
  if (bd) params.set("batteryDepth", String(Math.round(bd * scale)));
  if (bh) params.set("batteryHeight", String(Math.round(bh * scale)));
  if (args.batteryCount) params.set("batteryCount", String(args.batteryCount));
  if (args.systemVoltage) params.set("systemVoltage", String(args.systemVoltage));
  // BATTID (D2/D3): a catalogue battery id, so the studio uses that battery's data (use-battery-id-param.ts).
  const batteryId = String(args.batteryId ?? "");
  if (/^[1-9]\d{0,9}$/.test(batteryId)) params.set("batteryId", batteryId);

  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/** Extract up to 3 unique battery model names from recommendation tool output. */
export function collectBatteries(data: Record<string, unknown> | null): string[] {
  if (!data || typeof data !== "object") return [];
  const names: string[] = [];

  const rec = data.recommendation as Record<string, unknown> | undefined;
  const recName = (rec?.battery as Record<string, unknown> | undefined)?.model_name;
  if (typeof recName === "string" && recName) names.push(recName);

  const alts = data.alternatives as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(alts)) {
    for (const alt of alts) {
      const altName = (alt?.battery as Record<string, unknown> | undefined)?.model_name;
      if (typeof altName === "string" && altName && !names.includes(altName)) {
        names.push(altName);
      }
      if (names.length >= 3) break;
    }
  }
  return names;
}

/** Return deterministic action buttons for a given tool result. */
export function getActionsForTool(
  toolName: string,
  args: Record<string, unknown>,
  output: unknown,
): FooterAction[] {
  const data = output as Record<string, unknown> | null;

  // No actions on error results, or on a result that was not calculated (EBATT-559 needsConfirmation)
  if (data && typeof data === "object" && "error" in data) return [];
  if (isNeedsConfirmation(data)) return [];

  switch (toolName) {
    case "calculateIEEE485":
      return [
        { id: "layout", label: "Optimize Room Layout", message: "Optimize the room layout for this battery configuration", variant: "primary" },
        { id: "risk", label: "Assess Design Risk", message: "Assess the design risk for this battery system", variant: "secondary" },
        { id: "quote", label: "Request Quote", message: "Create a quote request for this battery system", variant: "secondary" },
      ];

    case "optimizeLayout":
      return [
        { id: "room-layout", label: "View Room Layout", href: buildLayoutUrl("/room-layout", args, false), variant: "primary" },
        { id: "3d-view", label: "View 3D Layout", href: buildLayoutUrl("/room-layout-3d", args, true), variant: "outline" },
        { id: "risk", label: "Assess Design Risk", message: "Assess the design risk for this battery system layout", variant: "secondary" },
      ];

    case "generateSpatialLayout": {
      let gslLayoutUrl = "/room-layout";
      let gslLayout3dUrl = "/room-layout-3d";
      try {
        const stored = sessionStorage.getItem(LAYOUT_PREFILL_KEY);
        if (stored) {
          const storedData = JSON.parse(stored) as Record<string, unknown>;
          gslLayoutUrl = buildLayoutUrl("/room-layout", storedData, false);
          gslLayout3dUrl = buildLayoutUrl("/room-layout-3d", storedData, true);
        }
      } catch { /* sessionStorage unavailable — graceful no-op */ }
      return [
        { id: "room-layout", label: "View Room Layout", href: gslLayoutUrl, variant: "primary" },
        { id: "3d-view", label: "View 3D Layout", href: gslLayout3dUrl, variant: "outline" },
      ];
    }

    case "validateClearances": {
      let vcLayoutUrl = "/room-layout";
      let vcLayout3dUrl = "/room-layout-3d";
      try {
        const stored = sessionStorage.getItem(LAYOUT_PREFILL_KEY);
        if (stored) {
          const storedData = JSON.parse(stored) as Record<string, unknown>;
          vcLayoutUrl = buildLayoutUrl("/room-layout", storedData, false);
          vcLayout3dUrl = buildLayoutUrl("/room-layout-3d", storedData, true);
        }
      } catch { /* sessionStorage unavailable — graceful no-op */ }
      return [
        { id: "room-layout", label: "View Room Layout", href: vcLayoutUrl, variant: "primary" },
        { id: "3d-view", label: "View 3D Layout", href: vcLayout3dUrl, variant: "outline" },
      ];
    }

    case "designSubstationBattery":
      return [
        { id: "layout", label: "Optimize Room Layout", message: "Optimize the room layout for this substation battery system", variant: "primary" },
        { id: "risk", label: "Assess Design Risk", message: "Assess the design risk", variant: "secondary" },
        { id: "quote", label: "Request Quote", message: "Create a quote request for this system", variant: "secondary" },
      ];

    case "calculateH2Zones":
      return [
        { id: "ventilation", label: "Design Ventilation System", message: "Design a ventilation system based on these H2 zone results", variant: "primary" },
      ];

    case "designVentilationSystem":
      return [
        { id: "h2zones", label: "Calculate H2 Zones", message: "Calculate hydrogen concentration zones", variant: "secondary" },
        { id: "quote", label: "Request Quote", message: "Create a quote request", variant: "secondary" },
      ];

    case "assessDesignRisk":
      return [
        { id: "quote", label: "Request Quote", message: "Create a quote request for this system", variant: "primary" },
      ];

    case "calculateShippingLogistics":
      return [
        { id: "quote", label: "Request Quote", message: "Create a quote request", variant: "secondary" },
        { id: "compare", label: "Compare Manufacturers", message: "Find and compare manufacturers for this battery system", variant: "secondary" },
      ];

    case "optimizeMechanicalLayout":
      return [
        { id: "room-layout", label: "View Room Layout", href: "/room-layout", variant: "primary" },
        { id: "3d-view", label: "View 3D Layout", href: "/room-layout-3d", variant: "outline" },
        { id: "quote", label: "Request Quote", message: "Create a quote request for this battery system", variant: "secondary" },
      ];

    case "compareQuoteResponses": {
      const quoteId = data?.quoteId as string | undefined;
      return quoteId
        ? [{ id: "accept", label: "View Quote Details", href: `/quotes/${quoteId}`, variant: "primary" }]
        : [];
    }

    case "recommendBatteries":
    case "advancedBatterySearch": {
      const batteries = collectBatteries(data);
      if (batteries.length === 0) {
        return [
          { id: "layout-generic", label: "Optimize room layout", message: "Optimize room layout", variant: "secondary" },
          { id: "quote-generic", label: "Request quote", message: "Request a quote", variant: "secondary" },
        ];
      }
      const actions: FooterAction[] = [];
      for (let i = 0; i < batteries.length; i++) {
        const name = batteries[i];
        actions.push(
          { id: `size-${name}`, label: `Size ${name}`, message: `Run IEEE 485 sizing with ${name}`, variant: i === 0 ? "primary" : "secondary" },
          { id: `layout-${name}`, label: `Layout ${name}`, message: `Optimize room layout for ${name}`, variant: "secondary" },
          { id: `quote-${name}`, label: `Quote ${name}`, message: `Request a quote for ${name}`, variant: "secondary" },
        );
      }
      return actions;
    }

    default:
      return [];
  }
}

export function ToolActionFooter({
  toolName,
  args,
  output,
}: {
  toolName: string;
  args: Record<string, unknown>;
  output: unknown;
}): React.ReactElement | null {
  const [clicked, setClicked] = useState(false);
  const chatAction = useChatAction();

  // Save optimization args to sessionStorage for cross-page bridge (BUG-FIX-14)
  useEffect(() => {
    if (toolName === "optimizeLayout" && args) {
      try {
        sessionStorage.setItem(LAYOUT_PREFILL_KEY, JSON.stringify({ ...args, savedAt: Date.now() }));
      } catch { /* sessionStorage unavailable — graceful no-op */ }
    }
  }, [toolName, args]);

  const actions = getActionsForTool(toolName, args, output);

  const handleClick = useCallback(
    (action: FooterAction): void => {
      if (clicked) return;
      setClicked(true);

      if (action.href) {
        window.open(action.href, "_blank");
        return;
      }

      if (action.message && chatAction) {
        chatAction.sendMessage(action.message);
      }
    },
    [clicked, chatAction],
  );

  if (actions.length === 0) return null;

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {actions.map((action) => (
        <button
          key={action.id}
          data-testid={`tool-action-${action.id}`}
          onClick={() => handleClick(action)}
          disabled={clicked}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${getVariantClasses(action.variant, clicked)}`}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}
