// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import React from 'react';

import { LoadProfileTable } from '@/components/hybrid/LoadProfileTable';
import { LoadProfileChart } from '@/components/hybrid/LoadProfileChart';
import { BatterySoCChart } from '@/components/hybrid/BatterySoCChart';
import { HourlyPowerChart } from '@/components/hybrid/HourlyPowerChart';
import { UnsuppliedChart } from '@/components/hybrid/UnsuppliedChart';

afterEach(cleanup);

const SUMMER = Array.from({ length: 24 }, () => '0');
const WINTER = Array.from({ length: 24 }, () => '0');
const SOC = Array.from({ length: 8760 }, (_, i) => 50 + (i % 30));
const LOAD = Array.from({ length: 8760 }, () => 1000);
const UNSUPPLIED = Array.from({ length: 8760 }, () => 0);

describe('Sprint 2c-iii cosmic chrome hooks', () => {
  it('LoadProfileTable renders hybrid-load-profile-table hook class', () => {
    const { container } = render(
      <LoadProfileTable
        summerLoads={SUMMER}
        winterLoads={WINTER}
        onSummerLoadChange={vi.fn()}
        onWinterLoadChange={vi.fn()}
      />
    );
    expect(container.querySelector('.hybrid-load-profile-table')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-load-profile-table__total-row')).toBeInTheDocument();
  });

  it('LoadProfileChart renders hybrid-load-profile-chart hook class and svg hook', () => {
    const { container } = render(<LoadProfileChart summerLoads={SUMMER} winterLoads={WINTER} />);
    expect(container.querySelector('.hybrid-load-profile-chart')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-load-profile-chart__svg')).toBeInTheDocument();
  });

  it('BatterySoCChart renders hybrid-batt-soc-chart hook class and title', () => {
    const { container } = render(<BatterySoCChart hourlySoC={SOC} resolution="daily" />);
    expect(container.querySelector('.hybrid-batt-soc-chart')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-batt-soc-chart__title')).toBeInTheDocument();
  });

  it('HourlyPowerChart renders hybrid-hourly-power-chart hook class and legend', () => {
    const { container } = render(
      <HourlyPowerChart hourlyLoad={LOAD} resolution="daily" />
    );
    expect(container.querySelector('.hybrid-hourly-power-chart')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-hourly-power-chart__legend')).toBeInTheDocument();
  });

  it('UnsuppliedChart renders hybrid-unsupplied-chart hook class and data-deficit header', () => {
    const { container } = render(
      <UnsuppliedChart hourlyUnsupplied={UNSUPPLIED} resolution="daily" />
    );
    expect(container.querySelector('.hybrid-unsupplied-chart')).toBeInTheDocument();
    expect(container.querySelector('.hybrid-unsupplied-chart__header[data-deficit]')).toBeInTheDocument();
  });
});
