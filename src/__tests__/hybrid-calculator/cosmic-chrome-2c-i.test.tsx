// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import { StepWizard } from '@/components/hybrid/StepWizard';
import { TopologySelector } from '@/components/hybrid/TopologySelector';
import { DIYProfessionalToggle } from '@/components/hybrid/DIYProfessionalToggle';
import { ComponentStepContent } from '@/components/hybrid/ComponentStepContent';
import { ReviewRunStep } from '@/components/hybrid/ReviewRunStep';

import { createDefaultFormState, DEFAULT_PV, DEFAULT_BATTERY, DEFAULT_GENERATOR } from '@/lib/hybrid-calculator/form-defaults';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import type { ControlMode } from '@/lib/hybrid-calculator/engine/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

afterEach(cleanup);

describe('Sprint 2c-i cosmic chrome hooks', () => {
  it('StepWizard renders hybrid-step-wizard hook class and data-state="current"', () => {
    const { container } = render(
      <StepWizard
        steps={['Topology', 'Components', 'Review']}
        currentStep={1}
        onStepClick={vi.fn()}
        isStepValid={() => true}
      />
    );
    expect(container.querySelector('.hybrid-step-wizard')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-step-wizard__step[data-state="current"]')).toBeInTheDocument();
  });

  it('TopologySelector renders hybrid-topology-selector hook class and card hook', () => {
    const { container } = render(
      <TopologySelector
        selected={TopologyType.PV_BATTERY}
        onSelect={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-topology-selector')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-topology-selector__card[data-selected="true"]')).toBeInTheDocument();
  });

  it('DIYProfessionalToggle renders hybrid-diy-toggle hook class and active button', () => {
    const { container } = render(
      <DIYProfessionalToggle value="professional" onChange={vi.fn()} />
    );
    expect(container.querySelector('.hybrid-diy-toggle')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-diy-toggle__button[data-active="true"]')).toBeInTheDocument();
  });

  it('ComponentStepContent renders hybrid-component-step hook class and summary hook', () => {
    const { container } = render(
      <ComponentStepContent
        topology={TopologyType.PV_BATTERY}
        controlMode={1 as ControlMode}
        pv={DEFAULT_PV}
        battery={DEFAULT_BATTERY}
        generator={DEFAULT_GENERATOR}
        onPVUpdate={vi.fn()}
        onBatteryUpdate={vi.fn()}
        onGeneratorUpdate={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-component-step')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-component-step__summary')).toBeInTheDocument();
  });

  it('ReviewRunStep renders hybrid-review-run-step hook class', () => {
    const formState = { ...createDefaultFormState(), topology: TopologyType.PV_BATTERY };
    const { container } = render(
      <ReviewRunStep
        formState={formState}
        onSimulationComplete={vi.fn() as (id: string, summary: SimulationSummary) => void}
      />
    );
    expect(container.querySelector('.hybrid-review-run-step')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-review-run-step__action-row')).toBeInTheDocument();
  });
});
