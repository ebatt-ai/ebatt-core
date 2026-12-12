"use client";
/**
 * EBATT-323 Sprint 2 (§5 Option A) — inline room-parameters form for the
 * IEEE 485 → H₂ ventilation derive action.
 *
 * Extracted from the calculator so the calculator MOD stays small. Owns its
 * own controlled state, seeded from `initial` (prefilled from the active
 * project's room dimensions / temperature range where available). The three
 * room dimensions are required; temperature / altitude / charging method carry
 * the route's own defaults (25 °C / 0 m / Float). Client-side min/max bounds
 * mirror the route Zod (`ieee485-bridge.ts`) as a UX nicety — the server
 * re-validates and remains the authority.
 */
import { useState } from "react";
import type { ReactElement } from "react";
import type { IEEE485VentRoomParams } from "@/lib/ventilation/bridge-client";
import { NumberInput } from "@/components/ui/NumberInput";
import { Select } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";

export interface IEEE485VentilationFormProps {
  initial: Partial<IEEE485VentRoomParams>;
  onSubmit: (params: IEEE485VentRoomParams) => void;
  disabled?: boolean;
}

const CHARGING_OPTIONS = [
  { value: "Float", label: "Float" },
  { value: "Boost", label: "Boost" },
];

export function IEEE485VentilationForm({
  initial,
  onSubmit,
  disabled = false,
}: IEEE485VentilationFormProps): ReactElement {
  const [roomLength, setRoomLength] = useState<number | "">(
    initial.roomLength ?? "",
  );
  const [roomWidth, setRoomWidth] = useState<number | "">(
    initial.roomWidth ?? "",
  );
  const [roomHeight, setRoomHeight] = useState<number | "">(
    initial.roomHeight ?? "",
  );
  const [temperatureCelsius, setTemperatureCelsius] = useState<number | "">(
    initial.temperatureCelsius ?? "",
  );
  const [altitudeMeters, setAltitudeMeters] = useState<number | "">(
    initial.altitudeMeters ?? "",
  );
  const [chargingMethod, setChargingMethod] = useState<"Float" | "Boost">(
    initial.chargingMethod ?? "Float",
  );

  const canSubmit =
    !disabled && roomLength !== "" && roomWidth !== "" && roomHeight !== "";

  function handleSubmit(): void {
    if (!canSubmit) return;
    onSubmit({
      roomLength: Number(roomLength),
      roomWidth: Number(roomWidth),
      roomHeight: Number(roomHeight),
      temperatureCelsius:
        temperatureCelsius === "" ? 25 : Number(temperatureCelsius),
      altitudeMeters: altitudeMeters === "" ? 0 : Number(altitudeMeters),
      chargingMethod,
    });
  }

  return (
    <div className="space-y-3">
      <p className="font-mono text-xs text-ink-3 uppercase tracking-wider">
        Room parameters
      </p>
      <div className="grid grid-cols-1 gap-3">
        <div>
          <label
            htmlFor="vent-room-length"
            className="block font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1"
          >
            Length (m)
          </label>
          <NumberInput
            id="vent-room-length"
            name="vent-room-length"
            value={roomLength}
            onChange={setRoomLength}
            min={1}
            max={100}
            step={0.1}
            suffix="m"
          />
        </div>
        <div>
          <label
            htmlFor="vent-room-width"
            className="block font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1"
          >
            Width (m)
          </label>
          <NumberInput
            id="vent-room-width"
            name="vent-room-width"
            value={roomWidth}
            onChange={setRoomWidth}
            min={1}
            max={100}
            step={0.1}
            suffix="m"
          />
        </div>
        <div>
          <label
            htmlFor="vent-room-height"
            className="block font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1"
          >
            Height (m)
          </label>
          <NumberInput
            id="vent-room-height"
            name="vent-room-height"
            value={roomHeight}
            onChange={setRoomHeight}
            min={1}
            max={20}
            step={0.1}
            suffix="m"
          />
        </div>
        <div>
          <label
            htmlFor="vent-temperature"
            className="block font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1"
          >
            Temperature (°C)
          </label>
          <NumberInput
            id="vent-temperature"
            name="vent-temperature"
            value={temperatureCelsius}
            onChange={setTemperatureCelsius}
            min={-40}
            max={60}
            step={1}
            suffix="°C"
          />
        </div>
        <div>
          <label
            htmlFor="vent-altitude"
            className="block font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1"
          >
            Altitude (m)
          </label>
          <NumberInput
            id="vent-altitude"
            name="vent-altitude"
            value={altitudeMeters}
            onChange={setAltitudeMeters}
            min={-200}
            max={3000}
            step={10}
            suffix="m"
          />
        </div>
        <div>
          <label
            htmlFor="vent-charging-method"
            className="block font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1"
          >
            Charging method
          </label>
          <Select
            id="vent-charging-method"
            name="vent-charging-method"
            value={chargingMethod}
            onChange={(v) => setChargingMethod(v === "Boost" ? "Boost" : "Float")}
            options={CHARGING_OPTIONS}
          />
        </div>
      </div>
      <Button variant="primary" disabled={!canSubmit} onClick={handleSubmit}>
        Derive ventilation
      </Button>
    </div>
  );
}
