import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

describe('IEEE 485 Load Profile chart z-index (issue #42)', () => {
  const source = readFileSync(
    join(__dirname, '..', '..', 'components', 'tools', 'LegacyIEEE485SizingCalculator.tsx'),
    'utf8',
  );
  const lines = source.split('\n');
  const chartWrapperLine = lines.find(
    (l) =>
      l.includes('relative') &&
      l.includes('p-4 bg-slate-800/50 rounded-xl border border-slate-700/50'),
  );

  it('locates the Load Profile chart wrapper className', () => {
    expect(chartWrapperLine).toBeDefined();
  });

  it('chart wrapper sits above sticky header (z-[60] > header z-50)', () => {
    expect(chartWrapperLine).toContain('z-[60]');
  });

  it('chart wrapper does not regress to the prior no-op z-10 (issue #42 prior failed fix in commit 38f98d2b)', () => {
    expect(chartWrapperLine).not.toMatch(/\bz-10\b/);
  });
});
