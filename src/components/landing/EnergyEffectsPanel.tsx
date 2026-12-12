"use client";

import { useState } from "react";
import type { EnergyParams } from "./energy-effects-sketch";
import { Plate } from "@/components/ui/Plate";

interface SliderConfig {
  label: string;
  key: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  format: (v: number) => string;
}

const SLIDERS: SliderConfig[] = [
  { label: "Orbit Motes", key: "orbitN", min: 0, max: 60, step: 1, defaultValue: 30, format: (v) => String(v) },
  { label: "Rising Ions", key: "ionN", min: 0, max: 100, step: 1, defaultValue: 55, format: (v) => String(v) },
  { label: "Grid Lines", key: "gridN", min: 0, max: 16, step: 1, defaultValue: 8, format: (v) => String(v) },
  { label: "Star Dust", key: "starN", min: 0, max: 70, step: 1, defaultValue: 35, format: (v) => String(v) },
  { label: "Opacity", key: "opacity", min: 0.1, max: 1.0, step: 0.05, defaultValue: 0.8, format: (v) => v.toFixed(2) },
  { label: "Glow", key: "glow", min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.7, format: (v) => v.toFixed(2) },
];

interface EnergyEffectsPanelProps {
  params: React.MutableRefObject<EnergyParams>;
}

export default function EnergyEffectsPanel({ params }: EnergyEffectsPanelProps) {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<EnergyParams>({ ...params.current });

  const handleChange = (key: string, value: number) => {
    params.current[key as keyof EnergyParams] = value;
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <>
      <button
        onClick={() => setOpen((o) => !o)}
        className="fixed bottom-4 left-4 z-50 w-10 h-10 rounded-full flex items-center justify-center bg-surface-deep border border-rim-hair text-ink-2 hover:text-ink-bright transition-colors"
        aria-label="Toggle energy effects settings"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M11.49 3.17c-.38-1.56-2.6-1.56-2.98 0a1.532 1.532 0 01-2.286.948c-1.372-.836-2.942.734-2.106 2.106.54.886.061 2.042-.947 2.287-1.561.379-1.561 2.6 0 2.978a1.532 1.532 0 01.947 2.287c-.836 1.372.734 2.942 2.106 2.106a1.532 1.532 0 012.287.947c.379 1.561 2.6 1.561 2.978 0a1.533 1.533 0 012.287-.947c1.372.836 2.942-.734 2.106-2.106a1.533 1.533 0 01.947-2.287c1.561-.379 1.561-2.6 0-2.978a1.532 1.532 0 01-.947-2.287c.836-1.372-.734-2.942-2.106-2.106a1.532 1.532 0 01-2.287-.947zM10 13a3 3 0 100-6 3 3 0 000 6z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div className="fixed bottom-16 left-4 z-50 w-[280px]">
          <Plate level={2} className="p-4">
            <h4 className="text-ink-bright text-sm font-semibold mb-3">Energy Effects</h4>
            {SLIDERS.map((s) => (
              <div key={s.key} className="flex items-center gap-2 mb-2 last:mb-0">
                <label className="text-ink-2 text-xs w-20 shrink-0">{s.label}</label>
                <input
                  type="range"
                  min={s.min}
                  max={s.max}
                  step={s.step}
                  value={values[s.key as keyof EnergyParams]}
                  onChange={(e) => handleChange(s.key, +e.target.value)}
                  className="flex-1 h-1 accent-[var(--rim)]"
                />
                <span className="text-ink-3 text-xs w-8 text-right tabular-nums">
                  {s.format(values[s.key as keyof EnergyParams])}
                </span>
              </div>
            ))}
          </Plate>
        </div>
      )}
    </>
  );
}
