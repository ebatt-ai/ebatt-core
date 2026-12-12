'use client';

import { useState, useCallback } from 'react';
import type { QuickDesignSolarData } from '@/lib/hybrid-calculator/auto-sizer/types';
import { getSolarFallback } from '@/lib/hybrid-calculator/auto-sizer/solar-fallback';
import type { QuickDesignLocation, GeocodeStatus, SolarStatus } from './types';

type GpsStatus = 'idle' | 'loading' | 'error';


interface GeocodeResult {
  lat: number;
  lng: number;
  displayName: string;
}

interface LocationInputProps {
  location: QuickDesignLocation | null;
  solarStatus: SolarStatus;
  onLocationSelect: (location: QuickDesignLocation, solarData: QuickDesignSolarData | null) => void;
  onBack: () => void;
}

export function LocationInput({ location, solarStatus: parentSolarStatus, onLocationSelect, onBack }: LocationInputProps): React.ReactElement {
  const [query, setQuery] = useState('');
  const [geocodeStatus, setGeocodeStatus] = useState<GeocodeStatus>('idle');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [solarStatus, setSolarStatus] = useState<SolarStatus>(parentSolarStatus);
  const [errorMsg, setErrorMsg] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [selectedLocation, setSelectedLocation] = useState<QuickDesignLocation | null>(location);
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('idle');
  const [gpsError, setGpsError] = useState('');

  const handleGeocode = useCallback(async (): Promise<void> => {
    if (!query.trim() || query.trim().length < 2) return;
    setGeocodeStatus('loading');
    setResults([]);
    setErrorMsg('');
    try {
      const res = await fetch('/api/v1/calculate/hybrid/geocode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query.trim() }),
      });
      if (!res.ok) {
        setGeocodeStatus('error');
        setErrorMsg(res.status === 429 ? 'Rate limit exceeded. Please wait a moment.' : 'Geocoding failed. Try manual coordinates.');
        return;
      }
      const data = await res.json();
      const geocodeResults: GeocodeResult[] = data.result?.results ?? [];
      if (geocodeResults.length === 0) {
        setGeocodeStatus('no-results');
        return;
      }
      setResults(geocodeResults);
      setGeocodeStatus('success');
    } catch {
      setGeocodeStatus('error');
      setErrorMsg('Network error. Try manual coordinates.');
    }
  }, [query]);

  const fetchSolarData = useCallback(async (lat: number, lng: number): Promise<QuickDesignSolarData | null> => {
    setSolarStatus('loading');
    try {
      const res = await fetch('/api/v1/calculate/hybrid/solar-lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: lat, longitude: lng }),
      });
      if (!res.ok) {
        setSolarStatus('loaded');
        return getSolarFallback(lat);
      }
      const data = await res.json();
      const monthlyClearness: number[] | undefined = data.result?.monthlyClearness;
      const monthlyTemps: number[] | undefined = data.result?.monthlyTemps;
      if (!monthlyClearness || !monthlyTemps) {
        setSolarStatus('loaded');
        return getSolarFallback(lat);
      }
      setSolarStatus('loaded');
      return { monthlyKtm: monthlyClearness, ambientTemp: monthlyTemps };
    } catch {
      setSolarStatus('loaded');
      return getSolarFallback(lat);
    }
  }, []);

  const handleResultSelect = useCallback(async (result: GeocodeResult): Promise<void> => {
    const loc: QuickDesignLocation = {
      latitude: result.lat,
      longitude: result.lng,
      displayName: result.displayName,
    };
    setSelectedLocation(loc);
    setResults([]);
    const solar = await fetchSolarData(result.lat, result.lng);
    onLocationSelect(loc, solar);
  }, [fetchSolarData, onLocationSelect]);

  const handleManualSubmit = useCallback(async (): Promise<void> => {
    const lat = parseFloat(manualLat);
    const lng = parseFloat(manualLng);
    if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setErrorMsg('Invalid coordinates. Latitude: -90 to 90, Longitude: -180 to 180.');
      return;
    }
    const loc: QuickDesignLocation = { latitude: lat, longitude: lng, displayName: `${lat.toFixed(4)}, ${lng.toFixed(4)}` };
    setSelectedLocation(loc);
    const solar = await fetchSolarData(lat, lng);
    onLocationSelect(loc, solar);
  }, [manualLat, manualLng, fetchSolarData, onLocationSelect]);

  const handleGpsLocate = useCallback((): void => {
    if (!navigator.geolocation) {
      setGpsStatus('error');
      setGpsError('GPS is not supported by your browser.');
      return;
    }
    setGpsStatus('loading');
    setGpsError('');
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const loc: QuickDesignLocation = {
          latitude: lat,
          longitude: lng,
          displayName: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        };
        setSelectedLocation(loc);
        setGpsStatus('idle');
        const solar = await fetchSolarData(lat, lng);
        onLocationSelect(loc, solar);
      },
      (err) => {
        setGpsStatus('error');
        setGpsError(
          err.code === 1 ? 'Location access denied. Please allow location access or search manually.'
            : 'Unable to determine location. Try searching manually.',
        );
      },
      { timeout: 10000, maximumAge: 300000 },
    );
  }, [fetchSolarData, onLocationSelect]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleGeocode();
    }
  }, [handleGeocode]);

  return (
    <div>
      <h2 className="text-xl font-semibold text-slate-200 mb-2">Where is the site?</h2>
      <p className="text-slate-400 mb-6 text-sm">
        Enter an address or place name. We&apos;ll fetch solar resource data automatically.
      </p>

      {!manualMode ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="e.g. Nairobi, Kenya"
              className="flex-1 px-4 py-3 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
            />
            <button
              type="button"
              onClick={handleGeocode}
              disabled={geocodeStatus === 'loading' || query.trim().length < 2}
              className="px-5 py-3 rounded-lg bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {geocodeStatus === 'loading' ? 'Searching...' : 'Search'}
            </button>
          </div>

          <button
            type="button"
            onClick={handleGpsLocate}
            disabled={gpsStatus === 'loading'}
            className="flex items-center gap-2 text-sm text-slate-400 hover:text-blue-400 transition-colors disabled:opacity-40"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
              <path fillRule="evenodd" d="M9.69 18.933l.003.001C9.89 19.02 10 19 10 19s.11.02.308-.066l.002-.001.006-.003.018-.008a5.741 5.741 0 00.281-.14c.186-.096.446-.24.757-.433.62-.384 1.445-.966 2.274-1.765C15.302 14.988 17 12.493 17 9A7 7 0 103 9c0 3.492 1.698 5.988 3.355 7.584a13.731 13.731 0 002.273 1.765 11.842 11.842 0 00.976.544l.062.029.018.008.006.003zM10 11.25a2.25 2.25 0 100-4.5 2.25 2.25 0 000 4.5z" clipRule="evenodd" />
            </svg>
            {gpsStatus === 'loading' ? 'Locating...' : 'Use My Location'}
          </button>
          {gpsStatus === 'error' && (
            <p className="text-amber-400 text-sm">{gpsError}</p>
          )}

          {geocodeStatus === 'no-results' && (
            <p className="text-amber-400 text-sm">No results found. Try a different search or use manual coordinates.</p>
          )}
          {geocodeStatus === 'error' && (
            <p className="text-red-400 text-sm">{errorMsg}</p>
          )}

          {results.length > 0 && (
            <div className="border border-slate-700 rounded-lg overflow-hidden">
              {results.map((r, i) => (
                <button
                  key={`${r.lat}-${r.lng}-${i}`}
                  type="button"
                  onClick={() => handleResultSelect(r)}
                  className="w-full px-4 py-3 text-left text-sm text-slate-200 hover:bg-slate-700 border-b border-slate-700 last:border-b-0 transition-colors"
                >
                  {r.displayName}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setManualMode(true)}
            className="text-sm text-slate-500 hover:text-slate-300 underline transition-colors"
          >
            Enter coordinates manually
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="manual-lat" className="block text-sm text-slate-400 mb-1">Latitude</label>
              <input
                id="manual-lat"
                type="number"
                step="any"
                value={manualLat}
                onChange={(e) => setManualLat(e.target.value)}
                placeholder="-1.2921"
                className="w-full px-4 py-3 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              />
            </div>
            <div>
              <label htmlFor="manual-lng" className="block text-sm text-slate-400 mb-1">Longitude</label>
              <input
                id="manual-lng"
                type="number"
                step="any"
                value={manualLng}
                onChange={(e) => setManualLng(e.target.value)}
                placeholder="36.8219"
                className="w-full px-4 py-3 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              />
            </div>
          </div>
          {errorMsg && <p className="text-red-400 text-sm">{errorMsg}</p>}
          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleManualSubmit}
              className="px-5 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-500 transition-colors"
            >
              Use Coordinates
            </button>
            <button
              type="button"
              onClick={() => { setManualMode(false); setErrorMsg(''); }}
              className="text-sm text-slate-500 hover:text-slate-300 underline transition-colors"
            >
              Back to address search
            </button>
          </div>
        </div>
      )}

      {selectedLocation && (
        <div className="mt-4 p-3 rounded-lg bg-slate-800/50 border border-slate-700">
          <div className="flex items-center gap-2">
            <span className="text-green-400 text-lg">{'\u2713'}</span>
            <span className="text-sm text-slate-300">{selectedLocation.displayName}</span>
            <span className="text-xs text-slate-500">
              ({selectedLocation.latitude.toFixed(4)}, {selectedLocation.longitude.toFixed(4)})
            </span>
          </div>
          <div className="flex items-center gap-2 mt-1">
            {solarStatus === 'loading' && <span className="text-xs text-slate-400">Loading solar data...</span>}
            {solarStatus === 'loaded' && (
              <span className="text-xs text-green-400">{'\u2713'} Solar data loaded</span>
            )}
            {solarStatus === 'error' && (
              <span className="text-xs text-amber-400">Solar data unavailable — heuristic fallback will be used</span>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-4 mt-6">
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 text-sm text-slate-400 hover:text-slate-200 transition-colors"
        >
          &larr; Back
        </button>
        {selectedLocation && (
          <span className="text-xs text-slate-500">Location set — select autonomy hours on the next step</span>
        )}
      </div>
    </div>
  );
}
