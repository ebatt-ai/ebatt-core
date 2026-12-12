'use client';

/**
 * DIYProfessionalToggle — DIY vs Professional fork on the simulation results
 * page. Persists choice in sessionStorage under 'ebatt.hybrid.installPath'
 * (spec §11 #8). Default is "Professional" per §2.5.
 *
 * Hydration-safe: sessionStorage is only read inside useEffect after mount,
 * matching the CountryOverrideSelect precedent (FR-cost-9 sticky-state).
 *
 * EBATT-229a Sprint 3 (spec §4.4 + §2.5).
 */
import { useEffect } from 'react';

const STORAGE_KEY = 'ebatt.hybrid.installPath';

export type InstallPath = 'diy' | 'professional';

export interface DIYProfessionalToggleProps {
  value: InstallPath;
  onChange: (next: InstallPath) => void;
}

export function DIYProfessionalToggle({
  value,
  onChange,
}: DIYProfessionalToggleProps): React.ReactElement {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if ((stored === 'diy' || stored === 'professional') && stored !== value) {
      onChange(stored);
    }
  }, []);

  function pick(next: InstallPath): void {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(STORAGE_KEY, next);
    }
    onChange(next);
  }

  const baseClass = 'px-3 py-1 text-sm rounded transition-colors';
  const activeClass = 'bg-blue-600 text-white';
  const inactiveClass = 'bg-slate-800 text-slate-400 hover:bg-slate-700';

  return (
    <div role="group" aria-label="Install path" className="hybrid-diy-toggle inline-flex gap-1">
      <button
        type="button"
        aria-pressed={value === 'professional'}
        onClick={() => pick('professional')}
        data-active={value === 'professional' ? 'true' : 'false'}
        className={`hybrid-diy-toggle__button ${baseClass} ${value === 'professional' ? activeClass : inactiveClass}`}
      >
        Professional
      </button>
      <button
        type="button"
        aria-pressed={value === 'diy'}
        onClick={() => pick('diy')}
        data-active={value === 'diy' ? 'true' : 'false'}
        className={`hybrid-diy-toggle__button ${baseClass} ${value === 'diy' ? activeClass : inactiveClass}`}
      >
        DIY
      </button>
    </div>
  );
}
