"use client";

import { useRouter } from "next/navigation";
import type { BatteryRow as BatteryRowType } from "@/lib/batteries/schemas";

interface BatteryRowProps {
  battery: BatteryRowType;
  isEven: boolean;
}

export default function BatteryRow({ battery, isEven }: BatteryRowProps) {
  const router = useRouter();

  return (
    <tr
      onClick={() => router.push(`/batteries/${battery.id}`)}
      className={`border-b border-slate-600/50 hover:bg-slate-700/30 cursor-pointer transition-colors ${
        isEven ? "bg-slate-800/30" : ""
      }`}
    >
      <td className="px-4 py-3 text-slate-200 font-medium whitespace-nowrap">
        {battery.model_name}
      </td>
      <td className="px-4 py-3 text-slate-300">{battery.chemistry}</td>
      <td className="px-4 py-3 text-slate-300 text-right tabular-nums">
        {battery.nominal_voltage}V
      </td>
      <td className="px-4 py-3 text-slate-300 text-right tabular-nums">
        {battery.nominal_capacity_ah} Ah
      </td>
      <td className="px-4 py-3 text-slate-300 text-right tabular-nums hidden md:table-cell">
        {battery.weight_kg !== null ? `${battery.weight_kg} kg` : "—"}
      </td>
      <td className="px-4 py-3 text-slate-300 text-sm hidden lg:table-cell">
        {battery.dimensions.length_mm} x {battery.dimensions.width_mm} x{" "}
        {battery.dimensions.height_mm} mm
      </td>
    </tr>
  );
}
