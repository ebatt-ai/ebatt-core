"use client";

import React, { useState, useCallback } from "react";
import dynamic from "next/dynamic";
import { CalculatorShell } from "@/components/ui/CalculatorShell";
import { Kicker } from "@/components/ui/Kicker";
import { Plate } from "@/components/ui/Plate";
import { Num } from "@/components/ui/Num";
import { useHybridForm } from "@/hooks/useHybridForm";
import { TopologySelector } from "@/components/hybrid/TopologySelector";
import { SystemConfigPanel } from "@/components/hybrid/SystemConfigPanel";
import { LoadProfileTable } from "@/components/hybrid/LoadProfileTable";
import { LoadProfileChart } from "@/components/hybrid/LoadProfileChart";
import { ComponentStepContent } from "@/components/hybrid/ComponentStepContent";
import { ReviewRunStep } from "@/components/hybrid/ReviewRunStep";
import { SimulationHistoryPanel } from "@/components/hybrid/SimulationHistoryPanel";
import { SimulationResultsView } from "./SimulationResultsView";
import { getPresetOptions } from "@/lib/hybrid-calculator/load-presets";
import type { SimulationSummary, SimulationOutput, ControlMode, TopologyType } from "@/lib/hybrid-calculator/engine/types";
import type { OptimizedDesign } from "./optimize/types";
import type { AutoSizerOutput, QuickDesignScenario } from "@/lib/hybrid-calculator/auto-sizer/types";
import { QuickDesignResults } from "@/components/hybrid/quick-design/QuickDesignResults";

const QuickDesignFlow = dynamic(
  () => import("@/components/hybrid/quick-design/QuickDesignFlow").then((m) => m.QuickDesignFlow),
  { ssr: false, loading: () => <div className="text-slate-400 text-center py-12">Loading Quick Design...</div> },
);

type CalculatorMode = "quick-design" | "fine-tune";

const STEP_LABELS = ["System", "Load Profile", "Components", "Review & Run"];

const TOPOLOGY_LABELS: Record<TopologyType, string> = {
  1: "Genset Only",
  2: "PV + Genset",
  3: "PV + Battery",
  4: "PV + Battery + Genset",
};

const QUICK_DESIGN_SECTIONS = [
  { id: "quick-design", label: "Quick Design Wizard", status: "current" as const },
];

const NOOP_SECTION_CHANGE = (): void => {};

function RightPanelLive({ form }: { form: ReturnType<typeof useHybridForm> }): React.ReactElement {
  const { topology, pv, battery, generator } = form.formState;

  const topologyName = topology !== null ? TOPOLOGY_LABELS[topology] : "—";
  const hasPv = topology === 2 || topology === 3 || topology === 4;
  const hasBatt = topology === 3 || topology === 4;
  const hasGen = topology === 1 || topology === 2 || topology === 4;

  // PV peak: dcOutput is stored as W (string). Display as kW with 1 decimal.
  const pvPeakWatts = Number.parseFloat(pv.dcOutput);
  const pvPeakKw = Number.isFinite(pvPeakWatts) ? pvPeakWatts / 1000 : null;
  const pvPeakDisplay = hasPv
    ? (pvPeakKw !== null ? `${pvPeakKw.toFixed(1)} kW` : "—")
    : "n/a";

  // Battery: numBatteries × nominalVoltage (V)
  const numBatt = Number.parseInt(battery.numBatteries, 10);
  const battV = Number.parseFloat(battery.nominalVoltage);
  const battDisplay = hasBatt
    ? (Number.isFinite(numBatt) && Number.isFinite(battV) ? `${numBatt} × ${battV} V` : "—")
    : "n/a";

  // Generator: nominalCapacity (kW)
  const genKw = Number.parseFloat(generator.nominalCapacity);
  const genDisplay = hasGen
    ? (Number.isFinite(genKw) ? `${genKw} kW` : "—")
    : "n/a";

  // Big number: PV peak kW for topologies with PV; gen kW for genset-only; "—" otherwise.
  let bigValue: string = "—";
  let bigSuffix: string = "";
  if (hasPv && pvPeakKw !== null) {
    bigValue = pvPeakKw.toFixed(1);
    bigSuffix = "kW PV";
  } else if (!hasPv && hasGen && Number.isFinite(genKw)) {
    bigValue = genKw.toFixed(1);
    bigSuffix = "kW Gen";
  }

  return (
    <>
      <Kicker color="rim">RESULT · HYBRID SYSTEM</Kicker>
      <div className="mt-4 flex items-baseline gap-2">
        <Num size="xl" color="ink-bright" weight={600}>
          {bigValue}
        </Num>
        {bigSuffix && <span className="text-ink-3 text-sm font-mono">{bigSuffix}</span>}
      </div>
      <p className="text-ink-3 text-sm mt-3">
        Run a simulation to see system metrics.
      </p>
      <div className="mt-6 border-t border-rim-hair pt-4">
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-ink-3">Topology</span>
            <span className="text-ink-2 font-mono">{topologyName}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-ink-3">PV peak</span>
            <span className="text-ink-2 font-mono">{pvPeakDisplay}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-ink-3">Battery</span>
            <span className="text-ink-2 font-mono">{battDisplay}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-ink-3">Generator</span>
            <span className="text-ink-2 font-mono">{genDisplay}</span>
          </div>
        </div>
      </div>
    </>
  );
}

export function CosmicHybridClient() {
  const form = useHybridForm();
  const [mode, setMode] = useState<CalculatorMode>("quick-design");
  const [quickDesignOutput, setQuickDesignOutput] = useState<AutoSizerOutput | null>(null);

  // Simulation result state
  const [simulationId, setSimulationId] = useState<string | null>(null);
  const [simulationSummary, setSimulationSummary] = useState<SimulationSummary | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const handleSimulationComplete = useCallback((id: string, summary: SimulationSummary): void => {
    setSimulationId(id);
    setSimulationSummary(summary);
  }, []);

  const handleLoadFromHistory = useCallback(async (id: string, summary: SimulationSummary): Promise<void> => {
    setSimulationId(id);
    setSimulationSummary(summary);
    setShowHistory(false);
  }, []);

  const handleQuickDesignCustomize = useCallback((scenario: QuickDesignScenario): void => {
    const { simulationInput } = scenario;
    // Pre-fill system config
    form.updateField("topology", simulationInput.system.topology);
    form.updateField("latitude", String(simulationInput.system.latitude));
    form.updateField("controlMode", simulationInput.system.controlMode);
    // Pre-fill PV
    if (simulationInput.pv) {
      form.handlePVUpdate("dcOutput", String(simulationInput.pv.pStc));
      form.handlePVUpdate("acOutput", String(simulationInput.pv.pInv));
      form.handlePVUpdate("tilt", String(simulationInput.pv.tilt));
      form.handlePVUpdate("azimuth", String(simulationInput.pv.azimuth));
    }
    // Pre-fill Battery
    if (simulationInput.battery) {
      form.handleBatteryUpdate("numBatteries", String(simulationInput.battery.nBatt));
      form.handleBatteryUpdate("nominalVoltage", String(simulationInput.battery.vDc));
      form.handleBatteryUpdate("minCharge", String(Number((simulationInput.battery.socMin * 100).toFixed(2))));
      // The carried CYC-1 bank's per-string discharge curve. The default
      // five-point curve is sized for a small bank; at this bank size the KiBaM
      // fit does not converge and the simulation route answers 400 (RA-5270f).
      if (scenario.batterySizing) {
        const perUnitAh = scenario.batterySizing.installedAh / scenario.batterySizing.nBatt;
        const c10 = perUnitAh / 10;
        form.handleBatteryUpdate("nominalCapacity", perUnitAh.toFixed(1));
        form.handleBatteryUpdate(
          "dischargeCurrents",
          [6, 2.6, 1.8, 1.2, 1].map((factor) => (c10 * factor).toFixed(2)),
        );
      }
    }
    // Pre-fill Generator
    if (simulationInput.generator) {
      form.handleGeneratorUpdate("nominalCapacity", String(simulationInput.generator.pGen));
      form.handleGeneratorUpdate("fuelEfficiency", String(simulationInput.generator.eFuel));
    }
    // Carry the CYC-1 bank onto the form for the report page (EBATT-952).
    form.updateField("cyclingSizing", scenario.batterySizing ?? null);
    // Switch to Fine Tune mode
    setQuickDesignOutput(null);
    setMode("fine-tune");
    form.setCurrentStep(0);
  }, [form]);

  const handleQuickDesignReset = useCallback((): void => {
    setQuickDesignOutput(null);
  }, []);

  const handleApplyOptimizedDesign = useCallback((design: OptimizedDesign): void => {
    if (design.pvPeakKw != null) {
      // pvPeakKw is in kW, formState.pv.dcOutput is in W (string)
      form.handlePVUpdate("dcOutput", String(Math.round(design.pvPeakKw * 1000)));
    }
    if (design.nBatt != null) {
      form.handleBatteryUpdate("numBatteries", String(design.nBatt));
    }
    if (design.pGen != null) {
      form.handleGeneratorUpdate("nominalCapacity", String(design.pGen));
    }
    if (design.controlMode != null) {
      form.updateField("controlMode", design.controlMode as ControlMode);
    }
    // Navigate back to wizard step 0 (System)
    setSimulationId(null);
    setSimulationSummary(null);
    form.setCurrentStep(0);
  }, [form]);

  // ── Results view ──────────────────────────────────────────────────────────

  if (simulationId && simulationSummary) {
    return (
      <SimulationResultsView
        simulationId={simulationId}
        simulationSummary={simulationSummary}
        topologyId={form.formState.topology ?? 1}
        formState={form.formState}
        onBack={() => { setSimulationId(null); setSimulationSummary(null); }}
        onApplyDesign={handleApplyOptimizedDesign}
      />
    );
  }

  // ── History view ──────────────────────────────────────────────────────────

  if (showHistory) {
    return (
      <Plate level={1}>
        <div className="max-w-4xl mx-auto px-4 py-8">
          <h1 className="text-3xl font-bold text-ink-bright mb-6">Hybrid Energy Calculator</h1>
          <SimulationHistoryPanel
            onLoadSimulation={handleLoadFromHistory}
            onBack={() => setShowHistory(false)}
          />
        </div>
      </Plate>
    );
  }

  // ── Step content ──────────────────────────────────────────────────────────

  function renderStepContent(): React.ReactElement {
    switch (form.currentStep) {
      case 0:
        return (
          <div className="space-y-8">
            <TopologySelector
              selected={form.formState.topology}
              onSelect={form.handleTopologySelect}
            />
            {form.formState.topology !== null && (
              <SystemConfigPanel
                latitude={form.formState.latitude}
                longitude={form.formState.longitude}
                controlMode={form.formState.controlMode}
                isControlModeEnabled={form.formState.topology === 4}
                onLatitudeChange={(v) => form.updateField("latitude", v)}
                onLongitudeChange={(v) => form.updateField("longitude", v)}
                onControlModeChange={(v) => form.updateField("controlMode", v)}
              />
            )}
          </div>
        );
      case 1:
        return (
          <div className="space-y-6">
            <h2 className="text-lg font-semibold text-slate-200">Load Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="loadPreset" className="block text-sm font-medium text-slate-300 mb-1">
                  Load Preset
                </label>
                <select
                  id="loadPreset"
                  value={form.formState.loadPreset}
                  onChange={(e) => form.handlePresetChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                >
                  {getPresetOptions().map((opt) => (
                    <option key={opt.id} value={opt.id}>{opt.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="summerSigma" className="block text-sm font-medium text-slate-300 mb-1">
                  Summer Dispersion (sigma)
                </label>
                <input
                  id="summerSigma"
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={form.formState.summerSigma}
                  onChange={(e) => form.updateField("summerSigma", e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label htmlFor="winterSigma" className="block text-sm font-medium text-slate-300 mb-1">
                  Winter Dispersion (sigma)
                </label>
                <input
                  id="winterSigma"
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={form.formState.winterSigma}
                  onChange={(e) => form.updateField("winterSigma", e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>
            <LoadProfileChart
              summerLoads={form.formState.summerLoads}
              winterLoads={form.formState.winterLoads}
            />
            <LoadProfileTable
              summerLoads={form.formState.summerLoads}
              winterLoads={form.formState.winterLoads}
              onSummerLoadChange={(i, v) => form.handleLoadCellChange("summerLoads", i, v)}
              onWinterLoadChange={(i, v) => form.handleLoadCellChange("winterLoads", i, v)}
            />
          </div>
        );
      case 2:
        return (
          <ComponentStepContent
            topology={form.formState.topology}
            controlMode={form.formState.controlMode}
            pv={form.formState.pv}
            battery={form.formState.battery}
            generator={form.formState.generator}
            latitude={form.formState.latitude}
            longitude={form.formState.longitude}
            onPVUpdate={form.handlePVUpdate}
            onBatteryUpdate={form.handleBatteryUpdate}
            onGeneratorUpdate={form.handleGeneratorUpdate}
          />
        );
      case 3:
        return (
          <ReviewRunStep
            formState={form.formState}
            onSimulationComplete={handleSimulationComplete}
          />
        );
      default:
        return <div />;
    }
  }

  return (
    <div className="min-h-screen bg-surface-0 text-ink-bright">
      <div className="max-w-5xl mx-auto px-4 py-8">
        <div className="flex items-start justify-between mb-2">
          <h1 className="text-3xl font-bold text-ink-bright">Hybrid Energy Calculator</h1>
          <button
            type="button"
            onClick={() => setShowHistory(true)}
            className="px-4 py-1.5 rounded-lg bg-surface-1 text-ink-2 hover:bg-surface-2 text-sm transition-colors"
          >
            Simulation History
          </button>
        </div>
        <p className="text-ink-3 mb-4">
          Simulate hybrid power systems with solar PV, battery storage, and diesel generators.
        </p>

        {/* Mode toggle */}
        <div className="flex gap-1 mb-8 p-1 bg-surface-1 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setMode("quick-design")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              mode === "quick-design"
                ? "bg-rim text-ink-bright"
                : "text-ink-3 hover:text-ink-2"
            }`}
          >
            Quick Design
          </button>
          <button
            type="button"
            onClick={() => setMode("fine-tune")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              mode === "fine-tune"
                ? "bg-rim text-ink-bright"
                : "text-ink-3 hover:text-ink-2"
            }`}
          >
            Fine Tune
          </button>
        </div>

        {mode === "quick-design" ? (
          <CalculatorShell
            title="Hybrid Energy Calculator"
            sections={QUICK_DESIGN_SECTIONS}
            currentSectionId="quick-design"
            onSectionChange={NOOP_SECTION_CHANGE}
            rightPanel={<RightPanelLive form={form} />}
          >
            {quickDesignOutput ? (
              <QuickDesignResults
                output={quickDesignOutput}
                onCustomize={handleQuickDesignCustomize}
                onReset={handleQuickDesignReset}
              />
            ) : (
              <QuickDesignFlow
                onComplete={(output: AutoSizerOutput) => setQuickDesignOutput(output)}
                onSwitchToFineTune={() => setMode("fine-tune")}
              />
            )}
          </CalculatorShell>
        ) : (
          <CalculatorShell
            title="Hybrid Energy Calculator"
            sections={STEP_LABELS.map((label, idx) => ({
              id: String(idx),
              label,
              status: idx < form.currentStep ? "complete" : idx === form.currentStep ? "current" : "pending",
            }))}
            currentSectionId={String(form.currentStep)}
            onSectionChange={(id) => form.setCurrentStep(Number(id))}
            rightPanel={<RightPanelLive form={form} />}
          >
            {renderStepContent()}
            <div className="flex justify-between mt-8">
              <button
                type="button"
                onClick={form.handleBack}
                disabled={form.currentStep === 0}
                className="px-6 py-2 rounded-lg bg-surface-1 text-ink-2 hover:bg-surface-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Back
              </button>
              <button
                type="button"
                onClick={form.handleNext}
                disabled={form.currentStep === STEP_LABELS.length - 1 || !form.isStepValid(form.currentStep)}
                className="px-6 py-2 rounded-lg bg-rim text-ink-bright hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Next
              </button>
            </div>
          </CalculatorShell>
        )}
      </div>
    </div>
  );
}

export default CosmicHybridClient;
