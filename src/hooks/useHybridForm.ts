/**
 * useHybridForm — Extracted form state management for the Hybrid Energy Calculator.
 *
 * Contains all useState, useCallback handlers for topology, presets, load cells,
 * PV/battery/generator updates, and step navigation.
 *
 * EBATT-103 Sprint 1: Extracted from HybridCalculatorClient.tsx to stay under 300-line gate.
 */

import { useState, useCallback } from 'react';
import { createDefaultFormState } from '@/lib/hybrid-calculator/form-defaults';
import { getPresetById } from '@/lib/hybrid-calculator/load-presets';
import type {
  HybridFormState,
  PVFormState,
  BatteryFormState,
  GeneratorFormState,
} from '@/lib/hybrid-calculator/form-types';
import type { TopologyType, ControlMode } from '@/lib/hybrid-calculator/engine/types';

const STEP_COUNT = 4;

export interface UseHybridFormReturn {
  formState: HybridFormState;
  currentStep: number;
  setCurrentStep: (step: number) => void;
  updateField: <K extends keyof HybridFormState>(key: K, value: HybridFormState[K]) => void;
  handleTopologySelect: (topology: TopologyType) => void;
  handlePresetChange: (presetId: string) => void;
  handleLoadCellChange: (season: 'summerLoads' | 'winterLoads', index: number, value: string) => void;
  handlePVUpdate: (field: keyof PVFormState, value: string | string[]) => void;
  handleBatteryUpdate: (field: keyof BatteryFormState, value: string | string[]) => void;
  handleGeneratorUpdate: (field: keyof GeneratorFormState, value: string) => void;
  isStepValid: (step: number) => boolean;
  handleNext: () => void;
  handleBack: () => void;
}

export function useHybridForm(): UseHybridFormReturn {
  const [formState, setFormState] = useState<HybridFormState>(createDefaultFormState);
  const [currentStep, setCurrentStep] = useState(0);

  const updateField = useCallback(<K extends keyof HybridFormState>(key: K, value: HybridFormState[K]): void => {
    setFormState(prev => ({ ...prev, [key]: value }));
  }, []);

  const handleTopologySelect = useCallback((topology: TopologyType): void => {
    setFormState(prev => ({
      ...prev,
      topology,
      controlMode: (topology === 4 ? prev.controlMode : 1) as ControlMode,
    }));
  }, []);

  const handlePresetChange = useCallback((presetId: string): void => {
    const preset = getPresetById(presetId);
    if (preset) {
      setFormState(prev => ({
        ...prev,
        loadPreset: presetId,
        summerLoads: preset.summerLoads.map(String),
        winterLoads: preset.winterLoads.map(String),
        battery: { ...prev.battery, nominalVoltage: preset.nominalVoltage },
        cyclingSizing: null,
      }));
    } else {
      setFormState(prev => ({ ...prev, loadPreset: presetId }));
    }
  }, []);

  const handleLoadCellChange = useCallback(
    (season: 'summerLoads' | 'winterLoads', index: number, value: string): void => {
      setFormState(prev => {
        const updated = [...prev[season]];
        updated[index] = value;
        return { ...prev, [season]: updated, loadPreset: 'custom' };
      });
    },
    []
  );

  const handlePVUpdate = useCallback((field: keyof PVFormState, value: string | string[]): void => {
    setFormState(prev => ({ ...prev, pv: { ...prev.pv, [field]: value } }));
  }, []);

  const handleBatteryUpdate = useCallback((field: keyof BatteryFormState, value: string | string[]): void => {
    setFormState(prev => ({
      ...prev,
      battery: { ...prev.battery, [field]: value },
      cyclingSizing: null,
    }));
  }, []);

  const handleGeneratorUpdate = useCallback((field: keyof GeneratorFormState, value: string): void => {
    setFormState(prev => ({ ...prev, generator: { ...prev.generator, [field]: value } }));
  }, []);

  const isStepValid = useCallback((step: number): boolean => {
    switch (step) {
      case 0: {
        if (formState.topology === null) return false;
        const lat = parseFloat(formState.latitude);
        const lng = parseFloat(formState.longitude);
        return (
          Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
          Number.isFinite(lng) && lng >= -180 && lng <= 180 &&
          !(lat === 0 && lng === 0)
        );
      }
      case 1:
        return formState.summerLoads.length === 24 && formState.winterLoads.length === 24;
      case 2:
        return true;
      case 3:
        return true;
      default:
        return false;
    }
  }, [formState.topology, formState.latitude, formState.longitude, formState.summerLoads.length, formState.winterLoads.length]);

  const handleNext = useCallback((): void => {
    if (currentStep < STEP_COUNT - 1 && isStepValid(currentStep)) {
      setCurrentStep(prev => prev + 1);
    }
  }, [currentStep, isStepValid]);

  const handleBack = useCallback((): void => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  }, [currentStep]);

  return {
    formState,
    currentStep,
    setCurrentStep,
    updateField,
    handleTopologySelect,
    handlePresetChange,
    handleLoadCellChange,
    handlePVUpdate,
    handleBatteryUpdate,
    handleGeneratorUpdate,
    isStepValid,
    handleNext,
    handleBack,
  };
}
