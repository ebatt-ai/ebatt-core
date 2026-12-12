'use client';

import { useState, useCallback } from 'react';
import { detectHemisphere } from '@/lib/hybrid-calculator/form-types';
import type { ControlMode } from '@/lib/hybrid-calculator/engine/types';

const CONTROL_MODE_LABELS: Record<ControlMode, string> = {
  1: 'Mode 1 — Battery grid former, genset backup',
  2: 'Mode 2 — Mixed master, genset cycle charging',
  3: 'Mode 3 — Mixed master, genset load following',
  4: 'Mode 4 — Genset grid former, battery ramp control',
};

const INPUT_CLASS =
  'w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-white ' +
  'focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none';

interface GeocodeResult {
  lat: number;
  lng: number;
  displayName: string;
}

interface SystemConfigPanelProps {
  latitude: string;
  longitude: string;
  controlMode: ControlMode;
  isControlModeEnabled: boolean;
  onLatitudeChange: (value: string) => void;
  onLongitudeChange: (value: string) => void;
  onControlModeChange: (value: ControlMode) => void;
}

export function SystemConfigPanel({
  latitude,
  longitude,
  controlMode,
  isControlModeEnabled,
  onLatitudeChange,
  onLongitudeChange,
  onControlModeChange,
}: SystemConfigPanelProps): React.ReactElement {
  const hemisphere = detectHemisphere(latitude);

  const [addressQuery, setAddressQuery] = useState('');
  const [geocodeResults, setGeocodeResults] = useState<GeocodeResult[]>([]);
  const [geocodeLoading, setGeocodeLoading] = useState(false);
  const [geocodeError, setGeocodeError] = useState<string | null>(null);

  const handleGeocode = useCallback(async (): Promise<void> => {
    if (addressQuery.trim().length < 2) return;
    setGeocodeLoading(true);
    setGeocodeError(null);
    setGeocodeResults([]);
    try {
      const res = await fetch('/api/v1/calculate/hybrid/geocode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: addressQuery.trim() }),
      });
      const json = await res.json();
      if (!res.ok) {
        setGeocodeError(json.error?.message ?? 'Geocoding failed. Please enter coordinates manually.');
        return;
      }
      const results = (json.result?.results ?? []) as GeocodeResult[];
      if (results.length === 0) {
        setGeocodeError('No results found for this address. Try a different search term.');
        return;
      }
      setGeocodeResults(results);
    } catch {
      setGeocodeError('Network error. Please enter coordinates manually.');
    } finally {
      setGeocodeLoading(false);
    }
  }, [addressQuery]);

  const handleSelectResult = useCallback((result: GeocodeResult): void => {
    onLatitudeChange(String(result.lat));
    onLongitudeChange(String(result.lng));
    setGeocodeResults([]);
    setAddressQuery(result.displayName.split(',').slice(0, 2).join(','));
  }, [onLatitudeChange, onLongitudeChange]);

  return (
    <div className="hybrid-system-config-panel">
      <h2 className="text-lg font-semibold text-slate-200 mb-4">System Configuration</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
        {/* Address search */}
        <div className="sm:col-span-2 hybrid-system-config-panel__address-search">
          <label htmlFor="addressSearch" className="block text-sm font-medium text-slate-300 mb-1">
            Address / Place Lookup
          </label>
          <div className="flex gap-2">
            <input
              id="addressSearch"
              type="text"
              placeholder="e.g. Nairobi, Kenya"
              value={addressQuery}
              onChange={(e) => setAddressQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleGeocode(); } }}
              className={INPUT_CLASS}
            />
            <button
              type="button"
              onClick={handleGeocode}
              disabled={addressQuery.trim().length < 2 || geocodeLoading}
              data-state={geocodeLoading ? 'loading' : addressQuery.trim().length < 2 ? 'disabled' : 'idle'}
              className="px-4 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap hybrid-system-config-panel__search-btn"
            >
              {geocodeLoading ? 'Searching...' : 'Search'}
            </button>
          </div>
          {geocodeError && (
            <p className="text-sm text-amber-400 mt-1">{geocodeError}</p>
          )}
          {geocodeResults.length > 0 && (
            <ul className="mt-2 bg-slate-800 border border-slate-700 rounded-lg divide-y divide-slate-700 max-h-48 overflow-y-auto hybrid-system-config-panel__results">
              {geocodeResults.map((r, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => handleSelectResult(r)}
                    className="w-full text-left px-3 py-2 text-sm text-slate-200 hover:bg-slate-700 transition-colors hybrid-system-config-panel__result-item"
                  >
                    <span className="block truncate">{r.displayName}</span>
                    <span className="text-xs text-slate-500">{r.lat.toFixed(4)}, {r.lng.toFixed(4)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate-500 mt-1">Search for a city or address to auto-fill coordinates below.</p>
        </div>

        {/* Latitude */}
        <div>
          <label htmlFor="latitude" className="block text-sm font-medium text-slate-300 mb-1">
            Latitude (°)
          </label>
          <input
            id="latitude"
            type="number"
            min={-90}
            max={90}
            step="any"
            value={latitude}
            onChange={(e) => onLatitudeChange(e.target.value)}
            className={INPUT_CLASS}
          />
          {hemisphere && (
            <p className="text-xs text-slate-500 mt-1">
              {hemisphere === 'north' ? '🌍 Northern' : '🌍 Southern'} Hemisphere
            </p>
          )}
        </div>

        {/* Longitude */}
        <div>
          <label htmlFor="longitude" className="block text-sm font-medium text-slate-300 mb-1">
            Longitude (°)
          </label>
          <input
            id="longitude"
            type="number"
            min={-180}
            max={180}
            step="any"
            value={longitude}
            onChange={(e) => onLongitudeChange(e.target.value)}
            className={INPUT_CLASS}
          />
          <p className="text-xs text-slate-500 mt-1">Informational — used for project reference</p>
        </div>

        {/* Control Mode */}
        <div className="sm:col-span-2 hybrid-system-config-panel__control-mode" data-enabled={isControlModeEnabled ? 'true' : 'false'}>
          <label htmlFor="controlMode" className="block text-sm font-medium text-slate-300 mb-1">
            Control Mode
          </label>
          <select
            id="controlMode"
            value={controlMode}
            disabled={!isControlModeEnabled}
            onChange={(e) => onControlModeChange(Number(e.target.value) as ControlMode)}
            className={`w-full px-3 py-2 rounded-lg border outline-none ${
              isControlModeEnabled
                ? 'bg-slate-800 border-slate-700 text-white focus:border-blue-500 focus:ring-1 focus:ring-blue-500'
                : 'bg-slate-900 border-slate-800 text-slate-500 cursor-not-allowed'
            }`}
          >
            {([1, 2, 3, 4] as ControlMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {CONTROL_MODE_LABELS[mode]}
              </option>
            ))}
          </select>
          {!isControlModeEnabled && (
            <p className="text-xs text-slate-500 mt-1">
              Control mode selection is only available for PV + Battery + Genset topology.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
