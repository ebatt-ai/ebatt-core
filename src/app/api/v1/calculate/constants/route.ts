/**
 * GET /api/v1/calculate/constants
 * Returns available battery types, industries, and charging methods.
 * No proprietary data — only display labels and identifiers.
 */
import { NextResponse } from "next/server";
import { BUILD_VERSION } from "@/lib/build-version";
import {
  BATTERY_TYPES_IEEE485,
  BATTERY_TYPES_H2,
  INDUSTRY_PROFILES,
  STANDARD_VOLTAGES,
  CHARGING_METHODS,
  VENTILATION_TYPES,
} from "@/lib/calculations/shared/constants-public";

export const dynamic = "force-dynamic";

function headers(): Headers {
  const h = new Headers();
  h.set("Cache-Control", "public, max-age=3600");
  h.set("X-Build-Version", BUILD_VERSION);
  return h;
}

export async function GET(): Promise<Response> {
  return NextResponse.json(
    {
      success: true,
      result: {
        ieee485: {
          batteryTypes: BATTERY_TYPES_IEEE485.map((bt) => ({
            id: bt.id,
            name: bt.name,
            description: bt.description,
          })),
          industryProfiles: INDUSTRY_PROFILES.map((ip) => ({
            id: ip.id,
            name: ip.name,
            description: ip.description,
            criticality: ip.criticality,
          })),
          standardVoltages: STANDARD_VOLTAGES,
        },
        h2Venting: {
          batteryTypes: BATTERY_TYPES_H2.map((bt) => ({
            id: bt.id,
            name: bt.name,
            description: bt.description,
          })),
          chargingMethods: CHARGING_METHODS.map((cm) => ({
            id: cm.id,
            name: cm.name,
            description: cm.description,
          })),
          ventilationTypes: VENTILATION_TYPES.map((vt) => ({
            id: vt.id,
            name: vt.name,
            description: vt.description,
          })),
        },
      },
      metadata: {
        apiVersion: "1.0.0",
      },
    },
    { headers: headers() },
  );
}
