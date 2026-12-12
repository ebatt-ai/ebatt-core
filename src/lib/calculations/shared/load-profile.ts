/**
 * EBATT-786 (PRD Z2): the one-minute samples behind the IEEE 485 load-profile
 * chart, its "Peak Power" caption and the PDF chart image.
 *
 * A load is active on the half-open interval [startTime, endTime), the rule
 * the engine applies to every duty-cycle period (engine-ieee485.ts,
 * `periodStart >= load.startTime && periodStart < load.endTime`). Before
 * EBATT-786 the chart used a closed interval, so a load ending at minute 480
 * and one starting there were both counted at 480 and the caption printed
 * their sum as peak power.
 *
 * The closing sample (t = cycle end) counts every load whose end is the cycle
 * end, so a load that ends with the cycle is still drawn there and a
 * single-load profile charts as before.
 */
import type { LoadStep } from "./types";
import type { LoadProfileDataPoint } from "../../../../generated/types";

/** The fields of a load row the profile reads. */
export type ProfileLoad = Pick<LoadStep, "power" | "startTime" | "endTime" | "description">;

/** Whether `load` draws power at minute `t` of a cycle that ends at `cycleEnd`. */
export function isLoadActiveAt(load: ProfileLoad, t: number, cycleEnd: number): boolean {
  if (load.startTime >= load.endTime) return false;
  if (t < cycleEnd) return t >= load.startTime && t < load.endTime;
  return load.endTime >= cycleEnd;
}

/**
 * One sample per whole minute from 0 to the cycle end inclusive, in the shape
 * the calculators' charts read (`load{i}`, `loadName{i}`, `total`). Empty for
 * no loads or a cycle that ends at or before 0. Never mutates its input.
 */
export function buildLoadProfile(loads: readonly ProfileLoad[]): LoadProfileDataPoint[] {
  if (loads.length === 0) return [];
  const cycleEnd = Math.max(...loads.map((load) => load.endTime));
  if (cycleEnd <= 0) return [];

  const points: LoadProfileDataPoint[] = [];
  for (let t = 0; t <= cycleEnd; t++) {
    const point: LoadProfileDataPoint = { time: t, total: 0 };
    loads.forEach((load, index) => {
      if (isLoadActiveAt(load, t, cycleEnd)) {
        point[`load${index}`] = load.power;
        point.total += load.power;
        point[`loadName${index}`] = load.description || `Load ${index + 1}`;
      } else {
        point[`load${index}`] = 0;
      }
    });
    points.push(point);
  }
  return points;
}
