'use client';

/**
 * CountryOverrideSelect — native <select> letting the user override the
 * auto-detected country/region driving the cost resolver. 12 supported
 * countries + AU 7 states + NZ 2 islands + "Other / Use region default".
 *
 * Choice persists in sessionStorage across the tab life (matches the
 * EBATT-216 / EBATT-218 sticky-state pattern).
 *
 * EBATT-227 Sprint 3 (FR-cost-9).
 */
import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'ebatt:cost-country-override';

interface CountryOption {
  /** Composite value: `${countryCode}` or `${countryCode}:${regionCode}`, or "" for "Other". */
  value: string;
  label: string;
  countryCode: string | null;
  regionCode: string | null;
}

const OPTIONS: CountryOption[] = [
  { value: 'AU', label: 'Australia (national)', countryCode: 'AU', regionCode: null },
  { value: 'AU:NSW', label: 'Australia / NSW', countryCode: 'AU', regionCode: 'NSW' },
  { value: 'AU:VIC', label: 'Australia / VIC', countryCode: 'AU', regionCode: 'VIC' },
  { value: 'AU:QLD', label: 'Australia / QLD', countryCode: 'AU', regionCode: 'QLD' },
  { value: 'AU:WA', label: 'Australia / WA', countryCode: 'AU', regionCode: 'WA' },
  { value: 'AU:SA', label: 'Australia / SA', countryCode: 'AU', regionCode: 'SA' },
  { value: 'AU:TAS', label: 'Australia / TAS', countryCode: 'AU', regionCode: 'TAS' },
  { value: 'AU:NT', label: 'Australia / NT', countryCode: 'AU', regionCode: 'NT' },
  { value: 'NZ', label: 'New Zealand (national)', countryCode: 'NZ', regionCode: null },
  { value: 'NZ:NI', label: 'New Zealand / North Island', countryCode: 'NZ', regionCode: 'NI' },
  { value: 'NZ:SI', label: 'New Zealand / South Island', countryCode: 'NZ', regionCode: 'SI' },
  { value: 'FJ', label: 'Fiji', countryCode: 'FJ', regionCode: null },
  { value: 'TO', label: 'Tonga', countryCode: 'TO', regionCode: null },
  { value: 'WS', label: 'Samoa', countryCode: 'WS', regionCode: null },
  { value: 'VU', label: 'Vanuatu', countryCode: 'VU', regionCode: null },
  { value: 'SB', label: 'Solomon Islands', countryCode: 'SB', regionCode: null },
  { value: 'PG', label: 'Papua New Guinea', countryCode: 'PG', regionCode: null },
  { value: 'PH', label: 'Philippines', countryCode: 'PH', regionCode: null },
  { value: 'ID', label: 'Indonesia', countryCode: 'ID', regionCode: null },
  { value: 'TH', label: 'Thailand', countryCode: 'TH', regionCode: null },
  { value: 'VN', label: 'Vietnam', countryCode: 'VN', regionCode: null },
  { value: '', label: 'Other / Use region default', countryCode: null, regionCode: null },
];

function composeValue(country: string | null, region: string | null): string {
  if (!country) return '';
  return region ? `${country}:${region}` : country;
}

interface CountryOverrideSelectProps {
  resolvedCountry: string | null;
  resolvedRegion: string | null;
  detectedFromProjectContext: boolean;
  setCountry: (countryCode: string | null, regionCode?: string | null) => void;
}

export function CountryOverrideSelect({
  resolvedCountry,
  resolvedRegion,
  detectedFromProjectContext,
  setCountry,
}: CountryOverrideSelectProps): React.ReactElement {
  const initialFromProps = composeValue(resolvedCountry, resolvedRegion);

  const [value, setValue] = useState<string>(() => {
    if (typeof window === 'undefined') return initialFromProps;
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (stored !== null) return stored;
    return detectedFromProjectContext ? initialFromProps : '';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (stored === null && detectedFromProjectContext) {
      setValue(initialFromProps);
    }
  }, [initialFromProps, detectedFromProjectContext]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>): void => {
      const next = e.target.value;
      setValue(next);
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(STORAGE_KEY, next);
      }
      const opt = OPTIONS.find((o) => o.value === next);
      setCountry(opt?.countryCode ?? null, opt?.regionCode ?? null);
    },
    [setCountry],
  );

  const caption = detectedFromProjectContext && resolvedCountry
    ? `Auto-detected: ${resolvedCountry}${resolvedRegion ? ` · ${resolvedRegion}` : ''}`
    : 'Pick a country';

  return (
    <label className="flex flex-col gap-0.5 text-xs hybrid-country-override">
      <span className="sr-only">Country override</span>
      <select
        aria-label="Country override"
        value={value}
        onChange={handleChange}
        className="text-xs bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-300 hybrid-country-override__select"
      >
        {OPTIONS.map((o) => (
          <option key={o.value || 'other'} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <span className="text-[10px] text-slate-500 hybrid-country-override__caption" data-detected={detectedFromProjectContext && resolvedCountry ? 'true' : 'false'}>{caption}</span>
    </label>
  );
}
