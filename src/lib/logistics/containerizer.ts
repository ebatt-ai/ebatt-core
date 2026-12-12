/**
 * Containerization Calculator (EBATT-042)
 *
 * Greedy row-based packing algorithm for battery shipments.
 * Calculates pallet configuration, container selection, and utilization.
 *
 * Approach: batteries placed on pallets (row-based grid), pallets placed
 * in containers. Not an optimal 3D bin-packing solver — uses greedy
 * allocation for estimation purposes.
 */
import 'server-only';

import type {
  BatteryDimensions,
  ContainerizationInput,
  ContainerLoadResult,
  ContainerType,
  PalletType,
} from './types';
import {
  CONTAINER_SPECS,
  CONTAINER_TYPES_ORDERED,
  PALLET_SPECS,
  PALLETS_PER_CONTAINER,
  STACKING_LIMITS,
} from './constants';
import type { LogisticsChemistry } from './types';

/**
 * Calculate how many batteries fit on one pallet layer.
 * Uses a simple grid: floor(palletLength / batteryLength) * floor(palletWidth / batteryWidth).
 * Tries both orientations and picks the better fit.
 */
function batteriesPerPalletLayer(
  battery: BatteryDimensions,
  palletType: PalletType
): number {
  const pallet = PALLET_SPECS[palletType];

  const fitA =
    Math.floor(pallet.lengthMm / battery.lengthMm) *
    Math.floor(pallet.widthMm / battery.widthMm);

  const fitB =
    Math.floor(pallet.lengthMm / battery.widthMm) *
    Math.floor(pallet.widthMm / battery.lengthMm);

  return Math.max(fitA, fitB);
}

/**
 * Determine maximum stacking levels for a chemistry,
 * constrained by the pallet max load and container height.
 */
function effectiveStackingLevels(
  chemistry: LogisticsChemistry,
  batteryWeightKg: number,
  batteryHeightMm: number,
  palletType: PalletType,
  perLayer: number,
  containerType: ContainerType,
  maxStackingOverride?: number
): number {
  const pallet = PALLET_SPECS[palletType];
  const container = CONTAINER_SPECS[containerType];
  const chemLimit = STACKING_LIMITS[chemistry];

  const weightPerLayer = perLayer * batteryWeightKg;
  const maxByWeight =
    weightPerLayer > 0
      ? Math.floor((pallet.maxLoadKg - pallet.weightKg) / weightPerLayer)
      : 0;

  const availableHeight = container.internalHeightMm - pallet.heightMm;
  const maxByHeight =
    batteryHeightMm > 0
      ? Math.floor(availableHeight / batteryHeightMm)
      : 0;

  const limits = [chemLimit, maxByWeight, maxByHeight];
  if (maxStackingOverride != null) {
    limits.push(maxStackingOverride);
  }

  return Math.max(1, Math.min(...limits));
}

/**
 * Select the smallest container that can fit the required pallets.
 * Falls back to the largest container if none fit in a single container.
 */
function selectContainer(
  palletsRequired: number,
  palletType: PalletType,
  totalWeightKg: number
): ContainerType {
  for (const ct of CONTAINER_TYPES_ORDERED) {
    const maxPallets = PALLETS_PER_CONTAINER[ct][palletType];
    const maxPayload = CONTAINER_SPECS[ct].maxPayloadKg;
    if (palletsRequired <= maxPallets && totalWeightKg <= maxPayload) {
      return ct;
    }
  }
  return '40ft_hc';
}

/**
 * Calculate containerization for a battery shipment.
 *
 * @param input - Battery dimensions, weight, quantity, and container/pallet preferences
 * @param chemistry - Battery chemistry (for stacking limits)
 * @returns Container load result with utilization metrics
 */
export function calculateContainerLoad(
  input: ContainerizationInput,
  chemistry: LogisticsChemistry
): ContainerLoadResult {
  const {
    batteryDimensions,
    batteryWeightKg,
    quantity,
    palletType = 'EUR',
    maxStackingLevels,
  } = input;

  const perLayer = batteriesPerPalletLayer(batteryDimensions, palletType);

  if (perLayer === 0) {
    throw new Error(
      'Battery dimensions exceed pallet size — cannot fit even one battery on a pallet'
    );
  }

  // First pass: estimate pallets to select container
  const tempStackLevels = STACKING_LIMITS[chemistry];
  const tempPerPallet = perLayer * tempStackLevels;
  const tempPallets = Math.ceil(quantity / tempPerPallet);
  const totalBatteryWeight = quantity * batteryWeightKg;

  const containerType =
    input.containerType ?? selectContainer(tempPallets, palletType, totalBatteryWeight);

  // Second pass: calculate with actual container constraints
  const stackingLevels = effectiveStackingLevels(
    chemistry,
    batteryWeightKg,
    batteryDimensions.heightMm,
    palletType,
    perLayer,
    containerType,
    maxStackingLevels
  );

  const batteriesPerPallet = perLayer * stackingLevels;
  const palletsRequired = Math.ceil(quantity / batteriesPerPallet);
  const palletsPerContainer = PALLETS_PER_CONTAINER[containerType][palletType];
  const containersRequired = Math.ceil(palletsRequired / palletsPerContainer);
  const totalBatteriesLoaded = Math.min(
    containersRequired * palletsPerContainer * batteriesPerPallet,
    quantity
  );

  // Utilization calculations
  const container = CONTAINER_SPECS[containerType];
  const pallet = PALLET_SPECS[palletType];

  const batteryVolumeMm3 =
    batteryDimensions.lengthMm *
    batteryDimensions.widthMm *
    batteryDimensions.heightMm;
  const batteryVolumeM3 = batteryVolumeMm3 / 1e9;
  const totalBatteryVolumeM3 = totalBatteriesLoaded * batteryVolumeM3;
  const totalContainerVolumeM3 = containersRequired * container.internalVolumeM3;
  const volumeUtilization =
    totalContainerVolumeM3 > 0
      ? (totalBatteryVolumeM3 / totalContainerVolumeM3) * 100
      : 0;

  const palletTareWeight = palletsRequired * pallet.weightKg;
  const totalPayloadKg = totalBatteryWeight + palletTareWeight;
  const maxTotalPayload = containersRequired * container.maxPayloadKg;
  const weightUtilization =
    maxTotalPayload > 0
      ? (totalPayloadKg / maxTotalPayload) * 100
      : 0;

  const wastedCapacity =
    containersRequired * palletsPerContainer * batteriesPerPallet - quantity;

  return {
    containerType,
    batteriesPerPallet,
    stackingLevels,
    palletsRequired,
    containersRequired,
    totalBatteriesLoaded,
    volumeUtilizationPercent: Math.round(volumeUtilization * 10) / 10,
    weightUtilizationPercent: Math.round(weightUtilization * 10) / 10,
    palletsPerContainer,
    wastedCapacity: Math.max(0, wastedCapacity),
  };
}
