/** COPY §3 "Size and check" (docs/features-page/COPY.md:65-78); strings byte for byte, † removed. */
import type { FeatureEntry } from "./types";

export const SIZE_AND_CHECK: readonly FeatureEntry[] = [
  {
    id: "lead-acid-sizing", name: "Lead-acid battery sizing (IEEE 485)", section: "size",
    what: "Sizes a battery from a duty cycle and prints the worksheet: every period, its current, its rating factor, and the section that governed.",
    limit: "Vented cells use one manufacturer's OPzS data so far.",
    access: "open", action: "try", tryIt: { href: "/tools/ieee-485-battery-sizing" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "lfp-sizing", name: "Lithium (LFP) standby sizing", section: "size",
    what: "Runs three checks and takes the largest: ampere-hours, current against the BMS rating, and low state of charge. Counts racks as N and N+1.",
    limit: "Standby duty only. It does not size a battery that cycles daily.",
    access: "open", action: "try", tryIt: { href: "/tools/ieee-485-battery-sizing" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "lfp-current-by-temp", name: "Lithium current rating by temperature", section: "size",
    what: "Takes up to six temperature and current-rating pairs and uses the pair at or below the design temperature. It does not interpolate.",
    limit: "With no rating entered, it assumes 1 C and stamps the result 'provisional'. A design temperature below the coldest pair is refused.",
    access: "open", action: "try", tryIt: { href: "/tools/ieee-485-battery-sizing" }, gate: null,
    checkedOn: "2026-12-10",
  },
  {
    id: "nicd-ieee1115", name: "Nickel-cadmium sizing (IEEE 1115)", section: "size",
    what: "Sizes NiCd by the IEEE Std 1115-2025 section method, with manufacturer temperature derating by plate type and discharge time.",
    limit: "Derating is provisional where the cell maker's own data is not held. Sintered-plate cells are not sized below 20 °C, and no NiCd is sized below -20 °C. Without matching printed rows, the rating factor is the generic table, whose source is not recorded.",
    access: "open", action: "try", tryIt: { href: "/tools/ieee-485-battery-sizing" }, gate: null,
    checkedOn: "2026-12-13",
  },
  {
    id: "h2-ventilation", name: "Hydrogen ventilation (EN 50272-2)", section: "size",
    what: "Works out the airflow and the free opening for natural ventilation, and prints both on the report.",
    limit: "EN 50272-2 only. No other ventilation standard is checked.",
    access: "open", action: "try", tryIt: { href: "/tools/hydrogen-venting-calculator" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "h2-map", name: "Hydrogen concentration map", section: "size",
    what: "Maps hydrogen concentration bands across the room.",
    limit: "A map on screen. Not a hazardous-area drawing.",
    access: "account", action: "try", tryIt: { href: "/h2-zones" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "hybrid-simulation", name: "Hybrid and off-grid simulation", section: "size",
    what: "Steps through a year, hour by hour, for PV, battery and generator. Reports unserved energy, loss-of-load hours, fuel used and spilled PV. An optimiser searches sizes against cost and reliability.",
    limit: "One year, one battery condition. It does not model ageing.",
    access: "open", action: "try", tryIt: { href: "/hybrid-calculator" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "dc-configurator", name: "DC System Configurator", section: "size",
    what: "Enter load and backup time. It ranks complete standard DC systems from a catalogue.",
    limit: "The catalogue is seeded from one vendor's range, and prices are indicative. Each result shows its own data date and review status.",
    access: "open", action: "try", tryIt: { href: "/tools/dc-system-configurator" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "battery-search", name: "Battery catalogue search", section: "size",
    what: "Finds batteries by capacity, backup time, peak current and temperature, and scores them against the duty.",
    limit: "The catalogue covers few ranges so far.",
    access: "account", action: "try", tryIt: { href: "/battery-search" }, gate: null,
    checkedOn: "2026-12-08",
  },
  {
    id: "ai-assistant", name: "AI assistant", section: "size",
    what: "Answers a sizing question by running the same sizing, ventilation and configurator code as the tools. It stops and asks before changing a value you have fixed.",
    limit: "The numbers come from the tools. The words come from a language model, and can be wrong.",
    access: "open", action: "try", tryIt: { href: "/ai-assistant" }, gate: null,
    checkedOn: "2026-12-08",
  },
];
