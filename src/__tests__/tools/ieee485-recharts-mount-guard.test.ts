import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

describe('IEEE 485 Recharts mount guard (issue #45)', () => {
  // isChartMounted was lifted into the hook by EBATT-COSMIC-006 Sprint 0.5 fix
  // to reduce consumer useState count to ≤5. State + effect live in the hook;
  // the consumer receives it via destructuring and still gates <ResponsiveContainer>.
  const hookSource = readFileSync(
    join(__dirname, '..', '..', '..', 'src', 'hooks', 'useIEEE485CalculatorState.ts'),
    'utf8',
  );
  const consumerSource = readFileSync(
    join(__dirname, '..', '..', 'components', 'tools', 'LegacyIEEE485SizingCalculator.tsx'),
    'utf8',
  );

  it('declares isChartMounted state initialised to false (in hook)', () => {
    expect(hookSource).toMatch(
      /const\s+\[\s*isChartMounted\s*,\s*setIsChartMounted\s*\]\s*=\s*useState\(\s*false\s*\)/,
    );
  });

  it('flips isChartMounted to true inside a useEffect on mount (in hook)', () => {
    expect(hookSource).toMatch(/useEffect\(/);
    expect(hookSource).toMatch(/setIsChartMounted\(\s*true\s*\)/);
  });

  it('gates ResponsiveContainer behind {isChartMounted && (', () => {
    expect(consumerSource).toMatch(
      /\{\s*isChartMounted\s*&&\s*\(\s*\n?\s*<ResponsiveContainer/,
    );
  });
});
