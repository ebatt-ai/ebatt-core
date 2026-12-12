"use client";

import { useState, useEffect } from "react";
import { X } from "lucide-react";
import type {
  DischargeRateMap,
  PickerBattery,
} from "@/lib/batteries/schemas";
import CatalogBatteryTab from "./CatalogBatteryTab";
import UserBatteryTab from "./UserBatteryTab";

type PickerTab = "catalog" | "my-batteries";

interface BatteryPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (battery: PickerBattery, dischargeRates: DischargeRateMap) => void;
  /** Pre-filter by calculator's current batteryType (e.g. "vrla") */
  preFilterCalculatorType?: string;
}

const TAB_LABELS: Record<PickerTab, string> = {
  catalog: "Catalog",
  "my-batteries": "My Batteries",
};

export default function BatteryPickerModal({
  isOpen,
  onClose,
  onSelect,
  preFilterCalculatorType,
}: BatteryPickerModalProps) {
  const [activeTab, setActiveTab] = useState<PickerTab>("catalog");

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose();
    }
  };

  const handleSelect = (
    battery: PickerBattery,
    dischargeRates: DischargeRateMap,
  ) => {
    onSelect(battery, dischargeRates);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={handleBackdropClick}
    >
      <div className="relative w-full max-w-4xl max-h-[85vh] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Select Battery Model
            </h2>
            <p className="text-xs text-slate-400">
              {preFilterCalculatorType !== undefined
                ? "Choose a battery — picking a lithium module with stored ratings fills the lithium fields"
                : "Choose a battery"}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tab toggle */}
        <div className="flex px-6 pt-3 gap-1">
          {(Object.keys(TAB_LABELS) as PickerTab[]).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-1.5 text-sm font-medium rounded-t-lg transition-colors ${
                activeTab === tab
                  ? "bg-slate-800 text-white border border-slate-700 border-b-slate-800"
                  : "text-slate-400 hover:text-slate-300 hover:bg-slate-800/50"
              }`}
            >
              {TAB_LABELS[tab]}
            </button>
          ))}
        </div>

        {/* Tab content */}
        {activeTab === "catalog" ? (
          <CatalogBatteryTab
            onSelect={handleSelect}
            preFilterCalculatorType={preFilterCalculatorType}
            isOpen={isOpen}
          />
        ) : (
          <UserBatteryTab onSelect={handleSelect} isOpen={isOpen} />
        )}
      </div>
    </div>
  );
}
