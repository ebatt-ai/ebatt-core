/**
 * Deterministic mock API responses for EBATT-109 E2E tests.
 * Used with page.route() to intercept network requests.
 */

export const GEOCODE_RESPONSE = {
  success: true,
  result: {
    results: [
      { lat: -1.2921, lng: 36.8219, displayName: 'Nairobi, Kenya' },
      { lat: -1.3, lng: 36.85, displayName: 'Nairobi CBD, Kenya' },
    ],
  },
};

export const GEOCODE_EMPTY = {
  success: true,
  result: { results: [] },
};

export const SOLAR_LOOKUP_RESPONSE = {
  success: true,
  result: {
    monthlyClearness: [0.55, 0.56, 0.52, 0.45, 0.42, 0.40, 0.38, 0.42, 0.50, 0.53, 0.48, 0.52],
    monthlyTemps: [25, 26, 25, 23, 21, 19, 18, 19, 22, 24, 24, 25],
  },
};

export const MATCH_PRODUCTS_RESPONSE = {
  success: true,
  result: {
    products: [
      {
        batteryId: 101,
        modelName: 'PowerSafe SBS 190F',
        manufacturer: 'EnerSys',
        nominalCapacityAh: 190,
        nominalVoltage: 48,
        unitsNeeded: 4,
        capacityFitScore: 0.92,
      },
      {
        batteryId: 102,
        modelName: 'Pylontech US5000',
        manufacturer: 'Pylontech',
        nominalCapacityAh: 100,
        nominalVoltage: 48,
        unitsNeeded: 8,
        capacityFitScore: 0.85,
      },
      {
        batteryId: 103,
        modelName: 'BYD B-Box HVS',
        manufacturer: 'BYD',
        nominalCapacityAh: 128,
        nominalVoltage: 48,
        unitsNeeded: 6,
        capacityFitScore: 0.78,
      },
    ],
    vendors: [
      {
        manufacturerId: 1,
        manufacturerName: 'EnerSys',
        relevanceScore: 0.92,
        matchReasons: ['LFP chemistry', 'Capacity match', 'Regional availability'],
      },
      {
        manufacturerId: 2,
        manufacturerName: 'Pylontech',
        relevanceScore: 0.85,
        matchReasons: ['LFP chemistry', 'Competitive pricing'],
      },
    ],
  },
};

export const SIMULATION_CREATE_RESPONSE = {
  success: true,
  result: {
    id: 'sim-test-001',
    status: 'completed',
  },
};

export const CONTACT_CAPTURE_RESPONSE = {
  success: true,
  result: { ok: true },
};

/** Simulation response matching useSimulationVerification hook's expected shape */
export const SIMULATION_RESULT_RESPONSE = {
  success: true,
  result: {
    id: 'sim-test-001',
    status: 'completed',
    summary: {
      totalEnergyDemand: 10000,
      pvOutput: { usefulPV: 7200 }, // 72% renewable fraction
      generatorOutput: { fuelUsed: 3100 },
    },
  },
};

/** Simulation response with very different renewable fraction (triggers "Refined" badge) */
export const SIMULATION_REFINED_RESPONSE = {
  success: true,
  result: {
    id: 'sim-test-002',
    status: 'completed',
    summary: {
      totalEnergyDemand: 10000,
      pvOutput: { usefulPV: 3500 }, // 35% renewable — very different from heuristic
      generatorOutput: { fuelUsed: 6500 },
    },
  },
};
