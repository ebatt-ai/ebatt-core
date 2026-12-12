/**
 * IEEE 485-2020 Industry-Specific Engineering Factors
 * Aging multipliers, efficiency requirements, temperature ranges, margins.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

export const INDUSTRY_FACTORS: Record<
  string,
  {
    agingMultiplier: number;
    efficiencyRequirement: number;
    description: string;
    tempRange: { min: number; max: number; optimal: number };
    additionalMargin: number;
  }
> = {
  dataCenter: {
    agingMultiplier: 1.1,
    efficiencyRequirement: 0.98,
    description: "Data Center & IT Infrastructure",
    tempRange: { min: 20, max: 25, optimal: 22 },
    additionalMargin: 1.15,
  },
  telecom: {
    agingMultiplier: 1.05,
    efficiencyRequirement: 0.95,
    description: "Telecommunications",
    tempRange: { min: 15, max: 30, optimal: 25 },
    additionalMargin: 1.1,
  },
  healthcare: {
    agingMultiplier: 1.15,
    efficiencyRequirement: 0.97,
    description: "Healthcare Facilities",
    tempRange: { min: 18, max: 28, optimal: 23 },
    additionalMargin: 1.2,
  },
  industrial: {
    agingMultiplier: 1.0,
    efficiencyRequirement: 0.92,
    description: "Industrial Process Control",
    tempRange: { min: 10, max: 35, optimal: 25 },
    additionalMargin: 1.05,
  },
  switchgear: {
    agingMultiplier: 1.2,
    efficiencyRequirement: 0.95,
    description: "Switchgear & Protection Systems",
    tempRange: { min: 5, max: 40, optimal: 25 },
    additionalMargin: 1.25,
  },
  solarResidential: {
    agingMultiplier: 1.05,
    efficiencyRequirement: 0.94,
    description: "Solar PV - Residential",
    tempRange: { min: -10, max: 45, optimal: 25 },
    additionalMargin: 1.1,
  },
  solarCommercial: {
    agingMultiplier: 1.1,
    efficiencyRequirement: 0.95,
    description: "Solar PV - Commercial",
    tempRange: { min: -10, max: 45, optimal: 25 },
    additionalMargin: 1.15,
  },
  windFarm: {
    agingMultiplier: 1.15,
    efficiencyRequirement: 0.96,
    description: "Wind Farm Storage",
    tempRange: { min: -20, max: 45, optimal: 25 },
    additionalMargin: 1.2,
  },
  rapsRemote: {
    agingMultiplier: 1.25,
    efficiencyRequirement: 0.92,
    description: "RAPS - Remote Communities",
    tempRange: { min: -20, max: 50, optimal: 25 },
    additionalMargin: 1.3,
  },
  rapsMining: {
    agingMultiplier: 1.2,
    efficiencyRequirement: 0.93,
    description: "RAPS - Mining Sites",
    tempRange: { min: -10, max: 50, optimal: 25 },
    additionalMargin: 1.25,
  },
  microGrid: {
    agingMultiplier: 1.15,
    efficiencyRequirement: 0.94,
    description: "Microgrid Systems",
    tempRange: { min: -10, max: 45, optimal: 25 },
    additionalMargin: 1.2,
  },
  hybridPower: {
    agingMultiplier: 1.2,
    efficiencyRequirement: 0.95,
    description: "Hybrid Power Systems",
    tempRange: { min: -15, max: 45, optimal: 25 },
    additionalMargin: 1.25,
  },
};

export function getIndustryFactor(industryId: string): typeof INDUSTRY_FACTORS[string] {
  return INDUSTRY_FACTORS[industryId] || INDUSTRY_FACTORS.industrial;
}

export function validateTemperatureForIndustry(
  temperature: number,
  industryId: string,
): { isValid: boolean; warning?: string; recommendation?: string } {
  const industry = getIndustryFactor(industryId);
  const { min, max, optimal } = industry.tempRange;

  if (temperature < min || temperature > max) {
    return {
      isValid: false,
      warning: `Temperature ${temperature}\u00B0C is outside the recommended range for ${industry.description} (${min}\u00B0C to ${max}\u00B0C)`,
      recommendation: `Consider thermal management or use batteries rated for extended temperature range. Optimal: ${optimal}\u00B0C`,
    };
  }

  if (Math.abs(temperature - optimal) > 10) {
    return {
      isValid: true,
      warning: `Temperature ${temperature}\u00B0C deviates from optimal (${optimal}\u00B0C) for ${industry.description}`,
      recommendation: `Consider thermal management to improve battery life and performance.`,
    };
  }

  return { isValid: true };
}
