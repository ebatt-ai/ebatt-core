/**
 * Hybrid Energy Calculator — Load Profile Presets
 *
 * Hardcoded 24-hour load profiles for common application types.
 * Telecom preset matches Django CENTAUR HLFS_INIT defaults.
 * Residential/commercial/industrial are illustrative defaults.
 */

import { DEFAULT_SUMMER_LOADS, DEFAULT_WINTER_LOADS } from './form-defaults';

export interface LoadPreset {
  id: string;
  name: string;
  description: string;
  summerLoads: number[];
  winterLoads: number[];
  nominalVoltage: string;
}

/** Custom marker — no load arrays, signals user has edited cells */
export interface CustomPresetMarker {
  id: 'custom';
  name: string;
  description: string;
}

const TELECOM_PRESET: LoadPreset = {
  id: 'telecom',
  name: 'Telecom',
  description: 'Telecom tower — flat base with evening peak',
  summerLoads: DEFAULT_SUMMER_LOADS,
  winterLoads: DEFAULT_WINTER_LOADS,
  nominalVoltage: '48',
};

const RESIDENTIAL_PRESET: LoadPreset = {
  id: 'residential',
  name: 'Residential',
  description: 'Home — morning/evening peaks, midday valley',
  summerLoads: [
    15.0, 14.0, 13.5, 13.0, 13.0, 14.5, 18.0, 22.0,
    20.0, 17.0, 16.0, 15.5, 15.0, 15.5, 16.0, 17.0,
    19.0, 22.0, 25.0, 24.0, 22.0, 20.0, 18.0, 16.0,
  ],
  winterLoads: [
    16.0, 15.0, 14.5, 14.0, 14.0, 15.5, 19.0, 23.0,
    21.0, 18.0, 17.0, 16.5, 16.0, 16.5, 17.0, 18.0,
    20.0, 24.0, 27.0, 26.0, 24.0, 22.0, 19.0, 17.0,
  ],
  nominalVoltage: '48',
};

const COMMERCIAL_PRESET: LoadPreset = {
  id: 'commercial',
  name: 'Commercial',
  description: 'Office/retail — daytime peak (9-17), low overnight',
  summerLoads: [
    30.0, 28.0, 27.0, 26.0, 26.0, 28.0, 35.0, 50.0,
    65.0, 75.0, 78.0, 80.0, 78.0, 76.0, 74.0, 70.0,
    60.0, 45.0, 38.0, 35.0, 33.0, 32.0, 31.0, 30.0,
  ],
  winterLoads: [
    32.0, 30.0, 29.0, 28.0, 28.0, 30.0, 38.0, 55.0,
    70.0, 80.0, 82.0, 84.0, 82.0, 80.0, 78.0, 74.0,
    65.0, 50.0, 42.0, 38.0, 36.0, 35.0, 33.0, 32.0,
  ],
  nominalVoltage: '48',
};

const INDUSTRIAL_PRESET: LoadPreset = {
  id: 'industrial',
  name: 'Industrial',
  description: 'Factory — relatively flat high load 24/7',
  summerLoads: [
    105.0, 102.0, 100.0, 100.0, 102.0, 105.0, 110.0, 115.0,
    118.0, 120.0, 120.0, 118.0, 116.0, 118.0, 120.0, 120.0,
    118.0, 115.0, 112.0, 110.0, 108.0, 107.0, 106.0, 105.0,
  ],
  winterLoads: [
    108.0, 105.0, 103.0, 103.0, 105.0, 108.0, 112.0, 118.0,
    120.0, 122.0, 122.0, 120.0, 118.0, 120.0, 122.0, 122.0,
    120.0, 118.0, 115.0, 112.0, 110.0, 109.0, 108.0, 108.0,
  ],
  nominalVoltage: '220',
};

const MINING_CAMP_PRESET: LoadPreset = {
  id: 'mining-camp',
  name: 'Mining Camp',
  description: 'Remote 50-person camp — kitchen/lighting peaks, 55-65 kW',
  summerLoads: [
    42.0, 40.0, 38.0, 37.0, 37.0, 40.0, 48.0, 55.0,
    58.0, 60.0, 62.0, 63.0, 65.0, 62.0, 60.0, 58.0,
    55.0, 52.0, 56.0, 60.0, 58.0, 52.0, 48.0, 45.0,
  ],
  winterLoads: [
    44.0, 42.0, 40.0, 39.0, 39.0, 42.0, 50.0, 57.0,
    60.0, 62.0, 64.0, 65.0, 67.0, 64.0, 62.0, 60.0,
    57.0, 54.0, 58.0, 62.0, 60.0, 54.0, 50.0, 47.0,
  ],
  nominalVoltage: '48',
};

const ISLAND_RESORT_PRESET: LoadPreset = {
  id: 'island-resort',
  name: 'Island Resort',
  description: '20-room resort — AC-driven daytime, 40-45 kW peak',
  summerLoads: [
    18.0, 16.0, 15.0, 14.0, 14.0, 16.0, 22.0, 30.0,
    35.0, 38.0, 40.0, 42.0, 44.0, 45.0, 44.0, 42.0,
    40.0, 38.0, 36.0, 34.0, 30.0, 26.0, 22.0, 20.0,
  ],
  winterLoads: [
    16.0, 14.0, 13.0, 12.0, 12.0, 14.0, 20.0, 26.0,
    30.0, 32.0, 34.0, 36.0, 38.0, 38.0, 37.0, 35.0,
    33.0, 31.0, 30.0, 28.0, 26.0, 22.0, 19.0, 17.0,
  ],
  nominalVoltage: '48',
};

const RURAL_CLINIC_PRESET: LoadPreset = {
  id: 'rural-clinic',
  name: 'Rural Clinic',
  description: 'Health clinic — vaccine fridge 24/7 base, 6-7 kW peak',
  summerLoads: [
    1.8, 1.5, 1.5, 1.5, 1.5, 1.8, 3.0, 4.5,
    5.5, 6.0, 6.5, 7.0, 6.5, 6.0, 5.5, 5.0,
    4.5, 4.0, 3.5, 3.0, 2.5, 2.2, 2.0, 1.8,
  ],
  winterLoads: [
    2.0, 1.8, 1.8, 1.5, 1.5, 2.0, 3.2, 4.8,
    5.8, 6.2, 6.8, 7.2, 6.8, 6.2, 5.8, 5.2,
    4.8, 4.2, 3.8, 3.2, 2.8, 2.5, 2.2, 2.0,
  ],
  nominalVoltage: '48',
};

const EDGE_DATA_CENTRE_PRESET: LoadPreset = {
  id: 'edge-data-centre',
  name: 'Edge Data Centre',
  description: 'Containerised edge DC — near-flat ~55-82 kW, high availability',
  summerLoads: [
    60.0, 58.0, 56.0, 55.0, 55.0, 57.0, 62.0, 68.0,
    72.0, 75.0, 78.0, 80.0, 82.0, 80.0, 78.0, 76.0,
    74.0, 72.0, 70.0, 68.0, 66.0, 64.0, 62.0, 60.0,
  ],
  winterLoads: [
    62.0, 60.0, 58.0, 57.0, 57.0, 59.0, 64.0, 70.0,
    74.0, 76.0, 78.0, 80.0, 82.0, 80.0, 78.0, 76.0,
    74.0, 72.0, 70.0, 68.0, 66.0, 65.0, 64.0, 62.0,
  ],
  nominalVoltage: '400',
};

const AGRICULTURAL_PRESET: LoadPreset = {
  id: 'agricultural',
  name: 'Agricultural',
  description: 'Farm — irrigation pumps daytime, minimal night load',
  summerLoads: [
    2.0, 1.5, 1.5, 1.0, 1.0, 3.0, 12.0, 25.0,
    35.0, 42.0, 48.0, 50.0, 50.0, 48.0, 45.0, 38.0,
    28.0, 15.0, 8.0, 5.0, 3.5, 3.0, 2.5, 2.0,
  ],
  winterLoads: [
    2.0, 1.5, 1.5, 1.0, 1.0, 2.0, 8.0, 18.0,
    26.0, 32.0, 36.0, 38.0, 38.0, 36.0, 34.0, 28.0,
    20.0, 10.0, 6.0, 4.0, 3.0, 2.5, 2.5, 2.0,
  ],
  nominalVoltage: '48',
};

const RURAL_COMMUNITY_PRESET: LoadPreset = {
  id: 'rural-community',
  name: 'Rural Community',
  description: '~100 households — morning/evening domestic peaks',
  summerLoads: [
    18.0, 15.0, 13.0, 12.0, 12.0, 15.0, 25.0, 35.0,
    30.0, 25.0, 22.0, 20.0, 20.0, 22.0, 24.0, 28.0,
    32.0, 38.0, 42.0, 40.0, 35.0, 30.0, 25.0, 20.0,
  ],
  winterLoads: [
    20.0, 17.0, 15.0, 14.0, 14.0, 17.0, 28.0, 38.0,
    33.0, 28.0, 25.0, 23.0, 22.0, 24.0, 26.0, 30.0,
    35.0, 42.0, 48.0, 45.0, 40.0, 34.0, 28.0, 22.0,
  ],
  nominalVoltage: '48',
};

// Anchored to AS/NZS 4509.2 §3.4 Type-1 small-residence values for off-grid
// dwellings; minimal LED lighting, small fridge cycling, phone/laptop charging.
const TINY_HOME_PRESET: LoadPreset = {
  id: 'tiny-home',
  name: 'Tiny Home',
  description: 'Off-grid tiny home — minimal appliances, ~3-5 kWh/day',
  summerLoads: [
    0.05, 0.05, 0.05, 0.05, 0.05, 0.08, 0.20, 0.35,
    0.40, 0.15, 0.10, 0.10, 0.08, 0.10, 0.10, 0.15,
    0.25, 0.40, 0.60, 0.50, 0.35, 0.20, 0.10, 0.08,
  ],
  winterLoads: [
    0.06, 0.06, 0.06, 0.06, 0.06, 0.10, 0.25, 0.45,
    0.50, 0.20, 0.15, 0.12, 0.10, 0.12, 0.15, 0.20,
    0.35, 0.55, 0.75, 0.65, 0.45, 0.25, 0.15, 0.10,
  ],
  nominalVoltage: '48',
};

// Low-consumption household per IEC 62257-2 Tier-3/4 rural electrification:
// fridge, lights, fans, TV, water pump, gas cooking (no electric heat or A/C).
const MINIMAL_RESIDENTIAL_PRESET: LoadPreset = {
  id: 'minimal-residential',
  name: 'Minimal Residential',
  description: 'Low-consumption home, no A/C, gas cooking, ~8-12 kWh/day',
  summerLoads: [
    0.18, 0.15, 0.15, 0.15, 0.15, 0.18, 0.40, 0.70,
    1.00, 0.50, 0.35, 0.30, 0.25, 0.25, 0.30, 0.40,
    0.60, 0.90, 1.30, 1.10, 0.75, 0.45, 0.28, 0.20,
  ],
  winterLoads: [
    0.22, 0.20, 0.18, 0.18, 0.18, 0.22, 0.45, 0.75,
    1.10, 0.55, 0.40, 0.35, 0.30, 0.30, 0.35, 0.45,
    0.70, 1.00, 1.40, 1.20, 0.85, 0.50, 0.32, 0.25,
  ],
  nominalVoltage: '48',
};

// NREL OpenEI ResStock-derived: large suburban home with 3-tonne A/C cycling
// daytime in summer, electric heating boost in winter, EV charger 18-21h.
const LARGE_RESIDENTIAL_PRESET: LoadPreset = {
  id: 'large-residential',
  name: 'Large Residential',
  description: 'Large family home with A/C and EV charger, ~35-50 kWh/day',
  summerLoads: [
    0.40, 0.35, 0.30, 0.30, 0.35, 0.45, 0.90, 1.50,
    1.80, 1.50, 1.80, 2.20, 2.50, 2.80, 3.00, 2.80,
    2.50, 2.80, 4.20, 5.50, 5.00, 3.50, 1.80, 0.80,
  ],
  winterLoads: [
    0.48, 0.42, 0.38, 0.38, 0.42, 0.60, 1.30, 2.00,
    2.40, 1.70, 1.45, 1.40, 1.30, 1.40, 1.60, 2.10,
    2.80, 3.60, 5.00, 6.20, 5.60, 3.80, 2.00, 0.95,
  ],
  nominalVoltage: '48',
};

// Five tiny-home equivalents on a shared microgrid; diversity factor ~0.7
// flattens combined morning/evening peaks per IEC 62257-9-1 microgrid guidance.
const SMALL_COMMUNITY_PRESET: LoadPreset = {
  id: 'small-community',
  name: 'Small Community (5 homes)',
  description: 'Five tiny homes on shared microgrid, ~25 kWh/day',
  summerLoads: [
    0.35, 0.32, 0.30, 0.30, 0.30, 0.40, 0.90, 1.60,
    2.10, 1.20, 0.85, 0.70, 0.65, 0.65, 0.75, 0.95,
    1.40, 2.00, 3.00, 2.80, 1.90, 1.10, 0.65, 0.45,
  ],
  winterLoads: [
    0.38, 0.34, 0.32, 0.32, 0.34, 0.48, 1.05, 1.80,
    2.30, 1.35, 0.95, 0.80, 0.72, 0.72, 0.82, 1.05,
    1.60, 2.30, 3.30, 3.00, 2.05, 1.20, 0.72, 0.48,
  ],
  nominalVoltage: '48',
};

// ~50 standard households on rural microgrid; AS/NZS 4509.2 community-scale
// guidance with diversity factor ~0.5 across mixed-load dwellings.
const MID_COMMUNITY_PRESET: LoadPreset = {
  id: 'mid-community',
  name: 'Mid Community (50 homes)',
  description: '~50 households on rural microgrid, 150-250 kWh/day',
  summerLoads: [
    3.5, 3.2, 3.0, 3.0, 3.0, 4.0, 8.0, 13.0,
    14.0, 9.0, 7.0, 6.0, 5.5, 5.5, 6.0, 7.5,
    10.5, 13.5, 15.0, 14.0, 11.0, 7.5, 5.0, 3.8,
  ],
  winterLoads: [
    3.8, 3.4, 3.2, 3.2, 3.4, 4.5, 9.0, 14.0,
    14.5, 9.5, 7.5, 6.5, 6.0, 6.0, 6.5, 8.5,
    12.0, 15.0, 16.5, 15.5, 12.0, 8.0, 5.5, 4.0,
  ],
  nominalVoltage: '48',
};

// ~200-household township microgrid; aggregated load per IEC 62257-9-2 for
// rural electrification cooperatives, ~4× mid-community with similar shape.
const LARGE_COMMUNITY_PRESET: LoadPreset = {
  id: 'large-community',
  name: 'Large Community (200 homes)',
  description: '~200-household township microgrid, 600-900 kWh/day',
  summerLoads: [
    15.0, 13.0, 12.0, 12.0, 12.0, 15.0, 28.0, 45.0,
    50.0, 35.0, 28.0, 24.0, 22.0, 22.0, 24.0, 30.0,
    38.0, 48.0, 55.0, 52.0, 42.0, 30.0, 20.0, 16.0,
  ],
  winterLoads: [
    17.0, 14.0, 13.0, 13.0, 14.0, 17.0, 32.0, 50.0,
    54.0, 38.0, 30.0, 26.0, 24.0, 24.0, 26.0, 33.0,
    44.0, 55.0, 60.0, 58.0, 47.0, 33.0, 22.0, 18.0,
  ],
  nominalVoltage: '48',
};

// Per AS/NZS 4509.2 remote-area domestic schedule with bore-pump pulse 08-11h
// for water lift; covers 1-3 dwellings on a shared off-grid system.
const SMALL_RAPS_PRESET: LoadPreset = {
  id: 'small-raps',
  name: 'Small RAPS',
  description: '1-3 dwellings + bore pump, mid-morning irrigation pulse, ~25 kWh/day',
  summerLoads: [
    0.30, 0.28, 0.25, 0.25, 0.25, 0.35, 0.80, 1.20,
    2.50, 3.00, 2.80, 1.80, 0.70, 0.60, 0.55, 0.70,
    1.00, 1.50, 2.00, 1.80, 1.30, 0.80, 0.45, 0.30,
  ],
  winterLoads: [
    0.35, 0.32, 0.30, 0.28, 0.28, 0.40, 0.90, 1.40,
    2.20, 2.50, 2.30, 1.50, 0.75, 0.65, 0.60, 0.85,
    1.30, 1.90, 2.40, 2.10, 1.50, 0.90, 0.50, 0.35,
  ],
  nominalVoltage: '48',
};

// Remote station/homestead with 5-10 buildings, mid-morning irrigation pulse;
// AS/NZS 4509.2 commercial-rural schedule scaled ~4× small-RAPS.
const MID_RAPS_PRESET: LoadPreset = {
  id: 'mid-raps',
  name: 'Mid RAPS',
  description: 'Remote station 5-10 buildings + irrigation, ~95 kWh/day',
  summerLoads: [
    1.4, 1.2, 1.1, 1.1, 1.2, 1.6, 3.2, 5.0,
    8.0, 10.0, 9.5, 6.5, 2.8, 2.4, 2.2, 2.8,
    4.2, 6.0, 8.0, 7.0, 5.0, 3.2, 1.9, 1.5,
  ],
  winterLoads: [
    1.5, 1.3, 1.2, 1.2, 1.3, 1.7, 3.4, 5.3,
    7.2, 8.5, 8.0, 5.5, 2.9, 2.5, 2.4, 3.0,
    4.8, 6.8, 8.8, 7.8, 5.4, 3.4, 2.0, 1.6,
  ],
  nominalVoltage: '48',
};

// Remote community 15-20 dwellings + commercial loads (workshop/office/
// general store) with daytime commercial peak overlapping irrigation pulse.
const LARGE_RAPS_PRESET: LoadPreset = {
  id: 'large-raps',
  name: 'Large RAPS',
  description: '15-20 dwellings + commercial + irrigation, ~245 kWh/day',
  summerLoads: [
    3.5, 3.0, 2.8, 2.8, 3.0, 4.0, 8.0, 13.0,
    18.0, 22.0, 21.0, 16.0, 9.0, 8.0, 8.5, 10.0,
    13.0, 16.0, 19.0, 17.0, 12.0, 7.5, 4.5, 3.5,
  ],
  winterLoads: [
    3.8, 3.2, 3.0, 3.0, 3.2, 4.5, 9.0, 14.5,
    17.0, 20.0, 19.0, 14.5, 9.5, 8.5, 9.0, 11.0,
    15.0, 18.0, 21.0, 19.0, 13.0, 8.0, 5.0, 3.8,
  ],
  nominalVoltage: '48',
};

const CUSTOM_MARKER: CustomPresetMarker = {
  id: 'custom',
  name: 'Custom',
  description: 'User-edited load profile',
};

/** All named presets (excludes custom marker) */
export const LOAD_PRESETS: LoadPreset[] = [
  TELECOM_PRESET,
  RESIDENTIAL_PRESET,
  COMMERCIAL_PRESET,
  INDUSTRIAL_PRESET,
  MINING_CAMP_PRESET,
  ISLAND_RESORT_PRESET,
  RURAL_CLINIC_PRESET,
  EDGE_DATA_CENTRE_PRESET,
  AGRICULTURAL_PRESET,
  RURAL_COMMUNITY_PRESET,
  TINY_HOME_PRESET,
  SMALL_COMMUNITY_PRESET,
  MID_COMMUNITY_PRESET,
  LARGE_COMMUNITY_PRESET,
  MINIMAL_RESIDENTIAL_PRESET,
  LARGE_RESIDENTIAL_PRESET,
  SMALL_RAPS_PRESET,
  MID_RAPS_PRESET,
  LARGE_RAPS_PRESET,
];

/** All preset IDs including custom */
export const ALL_PRESET_IDS = [...LOAD_PRESETS.map(p => p.id), CUSTOM_MARKER.id] as const;

/** Lookup a named preset by ID. Returns undefined for 'custom' or unknown IDs. */
export function getPresetById(id: string): LoadPreset | undefined {
  return LOAD_PRESETS.find(p => p.id === id);
}

/** All options for the dropdown (includes custom marker) */
export function getPresetOptions(): Array<{ id: string; name: string; description: string }> {
  return [
    ...LOAD_PRESETS.map(p => ({ id: p.id, name: p.name, description: p.description })),
    { id: CUSTOM_MARKER.id, name: CUSTOM_MARKER.name, description: CUSTOM_MARKER.description },
  ];
}
