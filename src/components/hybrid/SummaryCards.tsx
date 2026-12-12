'use client';

import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

interface SummaryCardsProps {
  summary: SimulationSummary;
  topologyId: number;
}

interface StatCard {
  label: string;
  value: string;
  unit: string;
  color?: 'green' | 'amber' | 'red' | 'blue' | 'yellow' | 'slate';
}

function formatKWh(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toFixed(1);
}

function formatLitres(value: number): string {
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toFixed(0);
}

function unsuppliedColor(percent: number): 'green' | 'amber' | 'red' {
  if (percent < 1) return 'green';
  if (percent <= 5) return 'amber';
  return 'red';
}

const COLOR_CLASSES: Record<string, string> = {
  green: 'border-green-700 bg-green-950/30',
  amber: 'border-amber-700 bg-amber-950/30',
  red: 'border-red-700 bg-red-950/30',
  blue: 'border-blue-700 bg-blue-950/30',
  yellow: 'border-yellow-700 bg-yellow-950/30',
  slate: 'border-slate-700 bg-slate-800/50',
};

const VALUE_COLORS: Record<string, string> = {
  green: 'text-green-300',
  amber: 'text-amber-300',
  red: 'text-red-300',
  blue: 'text-blue-300',
  yellow: 'text-yellow-300',
  slate: 'text-white',
};

function hasPV(topologyId: number): boolean {
  return topologyId === TopologyType.PV_GENERATOR
    || topologyId === TopologyType.PV_BATTERY
    || topologyId === TopologyType.PV_BATTERY_GENERATOR;
}

function hasBattery(topologyId: number): boolean {
  return topologyId === TopologyType.PV_BATTERY
    || topologyId === TopologyType.PV_BATTERY_GENERATOR;
}

function hasGenerator(topologyId: number): boolean {
  return topologyId === TopologyType.GENERATOR_ONLY
    || topologyId === TopologyType.PV_GENERATOR
    || topologyId === TopologyType.PV_BATTERY_GENERATOR;
}

function buildCards(summary: SimulationSummary, topologyId: number): StatCard[] {
  const cards: StatCard[] = [];

  // Always shown
  cards.push({
    label: 'Total Demand',
    value: formatKWh(summary.totalEnergyDemand),
    unit: 'kWh',
    color: 'slate',
  });

  cards.push({
    label: 'Unsupplied Energy',
    value: formatKWh(summary.energyUnsupplied),
    unit: 'kWh',
    color: unsuppliedColor(summary.unsuppliedPercent),
  });

  cards.push({
    label: 'Unsupplied',
    value: summary.unsuppliedPercent.toFixed(1),
    unit: '%',
    color: unsuppliedColor(summary.unsuppliedPercent),
  });

  // PV cards
  if (hasPV(topologyId) && summary.pvOutput) {
    cards.push({
      label: 'PV Generated',
      value: formatKWh(summary.pvOutput.totalPV),
      unit: 'kWh',
      color: 'yellow',
    });
    cards.push({
      label: 'Useful PV',
      value: formatKWh(summary.pvOutput.usefulPV),
      unit: 'kWh',
      color: 'yellow',
    });
    cards.push({
      label: 'Excess PV',
      value: formatKWh(summary.pvOutput.excessPV),
      unit: 'kWh',
      color: 'yellow',
    });
  }

  // Battery card
  if (hasBattery(topologyId) && summary.batterySupplied != null) {
    cards.push({
      label: 'Battery Supplied',
      value: formatKWh(summary.batterySupplied),
      unit: 'kWh',
      color: 'blue',
    });
  }

  // Generator cards
  if (hasGenerator(topologyId) && summary.generatorOutput) {
    cards.push({
      label: 'Generator Output',
      value: formatKWh(summary.generatorOutput.loadSupplied),
      unit: 'kWh',
      color: 'green',
    });
    cards.push({
      label: 'Fuel Used',
      value: formatLitres(summary.generatorOutput.fuelUsed),
      unit: 'L',
      color: 'green',
    });
    cards.push({
      label: 'Excess Generator',
      value: formatKWh(summary.generatorOutput.excessGen),
      unit: 'kWh',
      color: 'green',
    });
  }

  return cards;
}

export function SummaryCards({ summary, topologyId }: SummaryCardsProps): React.ReactElement {
  const cards = buildCards(summary, topologyId);

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 hybrid-summary-cards">
      {cards.map((card) => {
        const colorClass = COLOR_CLASSES[card.color ?? 'slate'];
        const valueColor = VALUE_COLORS[card.color ?? 'slate'];
        return (
          <div
            key={card.label}
            className={`rounded-lg border p-3 ${colorClass} hybrid-summary-cards__card`}
            data-color={card.color ?? 'slate'}
          >
            <p className="text-xs text-slate-400 mb-1 hybrid-summary-cards__label">{card.label}</p>
            <p className={`text-xl font-semibold ${valueColor} hybrid-summary-cards__value`}>
              {card.value}
              <span className="text-sm font-normal ml-1 text-slate-400 hybrid-summary-cards__unit">{card.unit}</span>
            </p>
          </div>
        );
      })}
    </div>
  );
}

export { hasPV, hasBattery, hasGenerator, buildCards, formatKWh, formatLitres, unsuppliedColor };
