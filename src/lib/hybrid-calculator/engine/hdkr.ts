// SPDX-License-Identifier: GPL-3.0-only
// Based on Julius Susanto's synthetic-solar (GPL-3.0),
// https://github.com/susantoj/synthetic-solar
import 'server-only';

/**
 * HDKR Tilted Surface Irradiance Model
 *
 * Hay-Davies-Klucher-Reindl model for converting horizontal irradiance
 * to incident irradiance on a tilted surface.
 *
 * Based on:
 *   - Duffie & Beckman, "Solar Engineering of Thermal Processes"
 *   - Erbs et al., "Estimation of the diffuse radiation fraction for hourly,
 *     daily, and monthly-average global radiation", Solar Energy, 1982
 */

import { declination } from './solar-geometry';
import { trendSequence } from './synth-solar';
import type { HDKRParams } from './types';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Erbs diffuse fraction correlation.
 *
 * Three-piece empirical function of hourly clearness index.
 *
 * @param kt Hourly clearness index
 * @returns Diffuse fraction (0 to 1)
 */
function erbsDiffuseFraction(kt: number): number {
  if (kt <= 0.22) {
    return 1.0 - 0.09 * kt;
  }
  if (kt <= 0.8) {
    return (
      0.9511 -
      0.1604 * kt +
      4.388 * kt ** 2 -
      16.638 * kt ** 3 +
      12.336 * kt ** 4
    );
  }
  return 0.165;
}

/**
 * Generate 8760 hourly irradiance values on a tilted surface using the HDKR model.
 *
 * @param params HDKR parameters (G0, kt, latitude, tilt, azimuth, albedo)
 * @returns Array of 8760 hourly tilted surface irradiance values (W/m²)
 */
export function incidentHDKR(params: HDKRParams): number[] {
  const { G0, kt, latitude, tilt, azimuth, albedo } = params;

  const phi = latitude * DEG_TO_RAD;
  const beta = tilt * DEG_TO_RAD;
  const gamma = azimuth * DEG_TO_RAD;

  // Extraterrestrial trend irradiance
  const G0c = trendSequence(latitude);

  // Precompute hourly declination (repeat each day's value 24 times)
  const delta: number[] = new Array(8760);
  for (let d = 1; d <= 365; d++) {
    const dec = declination(d);
    const offset = (d - 1) * 24;
    for (let h = 0; h < 24; h++) {
      delta[offset + h] = dec;
    }
  }

  const Gt: number[] = new Array(8760);

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinBeta = Math.sin(beta);
  const cosBeta = Math.cos(beta);
  const sinGamma = Math.sin(gamma);
  const cosGamma = Math.cos(gamma);
  const halfBetaSin3 = Math.sin(beta / 2) ** 3;
  const halfCosBetaPlus1 = (1 + cosBeta) / 2;
  const halfCosBetaMinus1 = (1 - cosBeta) / 2;

  for (let i = 0; i < 8760; i++) {
    const h = (i % 24) + 1; // 1-indexed hour
    const omega = ((h - 12.5) * Math.PI) / 12;

    const sinDelta = Math.sin(delta[i]);
    const cosDelta = Math.cos(delta[i]);
    const cosOmega = Math.cos(omega);
    const sinOmega = Math.sin(omega);

    // Angle of incidence on tilted surface (5-term spherical trig)
    const cosTheta =
      sinDelta * sinPhi * cosBeta -
      sinDelta * cosPhi * sinBeta * cosGamma +
      cosDelta * cosPhi * cosBeta * cosOmega +
      cosDelta * sinPhi * sinBeta * cosGamma * cosOmega +
      cosDelta * sinBeta * sinGamma * sinOmega;

    // Zenith angle (2-term)
    const cosThetaZ = cosPhi * cosDelta * cosOmega + sinPhi * sinDelta;

    // Beam ratio
    const Rb = cosThetaZ > 0.001 ? cosTheta / cosThetaZ : 0;

    // Diffuse fraction and beam/diffuse split
    const Df = erbsDiffuseFraction(kt[i]);
    const Gb = (1 - Df) * G0[i];
    const Gd = Df * G0[i];

    // Horizon brightening factor
    const f = G0[i] > 0 ? Math.sqrt(Gb / G0[i]) : 0;

    // Anisotropy index
    const Ai = G0c[i] > 0 ? Gb / G0c[i] : 0;

    // HDKR global tilted irradiance
    const val =
      (Gb + Gd * Ai) * Rb +
      Gd * (1 - Ai) * halfCosBetaPlus1 * (1 + f * halfBetaSin3) +
      G0[i] * albedo * halfCosBetaMinus1;

    Gt[i] = Math.max(0, val);
  }

  return Gt;
}
