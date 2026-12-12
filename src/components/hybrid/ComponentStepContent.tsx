'use client';

import { getRequiredSections } from '@/lib/hybrid-calculator/form-types';
import { PVInputPanel } from './PVInputPanel';
import { BatteryInputPanel } from './BatteryInputPanel';
import { GeneratorInputPanel } from './GeneratorInputPanel';
import type { PVFormState, BatteryFormState, GeneratorFormState } from '@/lib/hybrid-calculator/form-types';
import type { TopologyType, ControlMode } from '@/lib/hybrid-calculator/engine/types';

interface ComponentStepContentProps {
  topology: TopologyType | null;
  controlMode: ControlMode;
  pv: PVFormState;
  battery: BatteryFormState;
  generator: GeneratorFormState;
  latitude?: string;
  longitude?: string;
  onPVUpdate: (field: keyof PVFormState, value: string | string[]) => void;
  onBatteryUpdate: (field: keyof BatteryFormState, value: string | string[]) => void;
  onGeneratorUpdate: (field: keyof GeneratorFormState, value: string) => void;
}

export function ComponentStepContent({
  topology,
  controlMode,
  pv,
  battery,
  generator,
  latitude,
  longitude,
  onPVUpdate,
  onBatteryUpdate,
  onGeneratorUpdate,
}: ComponentStepContentProps): React.ReactElement {
  const sections = getRequiredSections(topology);

  if (!sections.pv && !sections.battery && !sections.generator) {
    return (
      <div className="hybrid-component-step__empty text-slate-400 text-center py-12">
        <p className="text-lg">Select a topology in Step 1 to configure components.</p>
      </div>
    );
  }

  return (
    <div className="hybrid-component-step space-y-4">
      <h2 className="text-lg font-semibold text-slate-200">Component Configuration</h2>

      {sections.pv && (
        <details open className="group">
          <summary data-section="pv" className="hybrid-component-step__summary cursor-pointer select-none py-2 px-3 rounded-lg bg-slate-800/60 border border-slate-700 text-slate-200 font-medium hover:bg-slate-800 transition-colors">
            Solar PV
          </summary>
          <div className="mt-3 pl-1">
            <PVInputPanel pv={pv} onUpdate={onPVUpdate} latitude={latitude} longitude={longitude} />
          </div>
        </details>
      )}

      {sections.battery && (
        <details open className="group">
          <summary data-section="battery" className="hybrid-component-step__summary cursor-pointer select-none py-2 px-3 rounded-lg bg-slate-800/60 border border-slate-700 text-slate-200 font-medium hover:bg-slate-800 transition-colors">
            Battery Storage
          </summary>
          <div className="mt-3 pl-1">
            <BatteryInputPanel battery={battery} controlMode={controlMode} onUpdate={onBatteryUpdate} />
          </div>
        </details>
      )}

      {sections.generator && (
        <details open className="group">
          <summary data-section="generator" className="hybrid-component-step__summary cursor-pointer select-none py-2 px-3 rounded-lg bg-slate-800/60 border border-slate-700 text-slate-200 font-medium hover:bg-slate-800 transition-colors">
            Generator
          </summary>
          <div className="mt-3 pl-1">
            <GeneratorInputPanel generator={generator} onUpdate={onGeneratorUpdate} />
          </div>
        </details>
      )}
    </div>
  );
}
