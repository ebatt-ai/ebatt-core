'use client';

import type { TopologyType } from '@/lib/hybrid-calculator/engine/types';

interface TopologyOption {
  id: TopologyType;
  title: string;
  description: string;
  sections: string[];
  icon: string;
}

const TOPOLOGIES: TopologyOption[] = [
  {
    id: 1,
    title: 'Genset Only',
    description: 'Diesel/gas generator supplies all load',
    sections: ['Generator'],
    icon: '⚡',
  },
  {
    id: 2,
    title: 'PV + Genset',
    description: 'Solar PV with generator backup',
    sections: ['Solar PV', 'Generator'],
    icon: '☀️',
  },
  {
    id: 3,
    title: 'PV + Battery',
    description: 'Solar PV with battery storage (off-grid solar)',
    sections: ['Solar PV', 'Battery'],
    icon: '🔋',
  },
  {
    id: 4,
    title: 'PV + Battery + Genset',
    description: 'Full hybrid system with all components',
    sections: ['Solar PV', 'Battery', 'Generator'],
    icon: '🔄',
  },
];

interface TopologySelectorProps {
  selected: TopologyType | null;
  onSelect: (topology: TopologyType) => void;
}

export function TopologySelector({ selected, onSelect }: TopologySelectorProps): React.ReactElement {
  return (
    <div>
      <h2 className="text-lg font-semibold text-slate-200 mb-4">Select System Topology</h2>
      <div className="hybrid-topology-selector grid grid-cols-1 sm:grid-cols-2 gap-4">
        {TOPOLOGIES.map((topo) => {
          const isSelected = selected === topo.id;
          return (
            <button
              key={topo.id}
              type="button"
              onClick={() => onSelect(topo.id)}
              data-selected={isSelected ? 'true' : 'false'}
              className={`hybrid-topology-selector__card text-left p-5 rounded-xl border-2 transition-all duration-200 ${
                isSelected
                  ? 'border-blue-500 bg-blue-950/40 ring-1 ring-blue-500/30'
                  : 'border-slate-700 bg-slate-900 hover:border-slate-500 hover:bg-slate-800/80'
              }`}
            >
              <div className="flex items-start gap-3">
                <span className="text-2xl" role="img" aria-label={topo.title}>
                  {topo.icon}
                </span>
                <div className="flex-1 min-w-0">
                  <h3 className={`hybrid-topology-selector__title font-semibold ${isSelected ? 'text-blue-300' : 'text-slate-200'}`}>
                    {topo.title}
                  </h3>
                  <p className="text-sm text-slate-400 mt-1">{topo.description}</p>
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {topo.sections.map((section) => (
                      <span
                        key={section}
                        className={`hybrid-topology-selector__badge text-xs px-2 py-0.5 rounded-full ${
                          isSelected
                            ? 'bg-blue-900/50 text-blue-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {section}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
