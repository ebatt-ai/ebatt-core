/**
 * Quick Design UI Types — EBATT-109 Sprint 2
 *
 * State management types for the 5-step Quick Design flow.
 * Domain types (QuickDesignInput, AutoSizerOutput, etc.) live in
 * src/lib/hybrid-calculator/auto-sizer/types.ts — import from there.
 */

import type {
  AutonomyHours,
  BudgetPreference,
  QuickDesignSize,
  QuickDesignSolarData,
} from '@/lib/hybrid-calculator/auto-sizer/types';

export type QuickDesignStep = 1 | 2 | 3 | 4 | 5;

export type GeocodeStatus = 'idle' | 'loading' | 'success' | 'no-results' | 'error';
export type SolarStatus = 'idle' | 'loading' | 'loaded' | 'error';

export interface QuickDesignLocation {
  latitude: number;
  longitude: number;
  displayName: string;
}

export interface QuickDesignState {
  currentStep: QuickDesignStep;
  applicationId: string | null;
  sizeLevel: QuickDesignSize | null;
  location: QuickDesignLocation | null;
  solarData: QuickDesignSolarData | null;
  solarStatus: SolarStatus;
  autonomyHours: AutonomyHours | null;
  budgetPreference: BudgetPreference;
}

export const INITIAL_QUICK_DESIGN_STATE: QuickDesignState = {
  currentStep: 1,
  applicationId: null,
  sizeLevel: null,
  location: null,
  solarData: null,
  solarStatus: 'idle',
  autonomyHours: null,
  budgetPreference: 'balanced',
};

/** Display labels for autonomy hour options */
export const AUTONOMY_OPTIONS_DISPLAY: Record<AutonomyHours, string> = {
  4: '4 hours',
  8: '8 hours',
  12: '12 hours',
  18: '18 hours',
  24: '24 hours',
};
