// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ResponsiveContainer, AreaChart, Area } from 'recharts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';

describe('IEEE 485 ResponsiveContainer numeric-height fix (issue #45 attempt-03)', () => {
  afterEach(() => {
    cleanup();
  });

  it('does not emit recharts width/height warning when height={256} numeric prop is passed', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      render(
        <div>
          <ResponsiveContainer width="100%" height={256}>
            <AreaChart data={[]}>
              <Area dataKey="v" />
            </AreaChart>
          </ResponsiveContainer>
        </div>,
      );
      const warnings = warnSpy.mock.calls.map((c) => String(c[0]));
      expect(
        warnings.some((w) =>
          /width\(.+\) and height\(.+\) of chart should be greater than 0/.test(w),
        ),
      ).toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('emits the recharts width/height warning when height="100%" string is used (positive control — proves test catches regressions)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      render(
        <div>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={[]}>
              <Area dataKey="v" />
            </AreaChart>
          </ResponsiveContainer>
        </div>,
      );
      const warnings = warnSpy.mock.calls.map((c) => String(c[0]));
      expect(
        warnings.some((w) =>
          /width\(.+\) and height\(.+\) of chart should be greater than 0/.test(w),
        ),
      ).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('source contains <ResponsiveContainer width="100%" height={256}> on the IEEE 485 calculator', () => {
    const source = readFileSync(
      join(__dirname, '..', '..', 'components', 'tools', 'LegacyIEEE485SizingCalculator.tsx'),
      'utf8',
    );
    expect(source).toMatch(/<ResponsiveContainer\s+width="100%"\s+height=\{256\}>/);
    expect(source).not.toMatch(/<ResponsiveContainer\s+width="100%"\s+height="100%">/);
  });
});
