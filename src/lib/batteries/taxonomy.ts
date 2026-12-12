/**
 * Battery taxonomy — structured term definitions with aliases.
 * Ships as TypeScript constants (not D1). Reference data for <500 terms.
 * EBATT-006D Sprint 1, expanded EBATT-006E Sprint 1.
 */
import { IEEE485_TEMPERATURE_CLAUSE } from "@/lib/calculations/shared/constants-public";

export const TAXONOMY_CATEGORIES = [
  "chemistry",
  "application",
  "voltage_class",
  "form_factor",
  "compliance",
  "environment",
  "electrical_params",
  "safety",
  "testing",
  "logistics",
] as const;

export type TaxonomyCategory = (typeof TAXONOMY_CATEGORIES)[number];

/** A single term in the battery taxonomy. */
export interface TaxonomyTerm {
  /** Canonical display name used in our system. */
  canonical: string;
  /** Which category this term belongs to. */
  category: TaxonomyCategory;
  /** Synonyms, abbreviations, common misspellings — all lowercase. */
  aliases: string[];
  /** One-line explanation. */
  description: string;
  /** IEEE standard reference (optional). */
  ieeeRef?: string;
  /** How this term maps to search parameters. */
  mapTo?: {
    /** Search parameter field name (e.g., "chemistry", "applicationType"). */
    field: string;
    /** Search parameter value (e.g., "VRLA", "substation"). */
    value: string;
  };
}

/**
 * The battery taxonomy — all known terms with aliases and mappings.
 * Aliases MUST be lowercase — normalizer converts input to lowercase before matching.
 */
export const BATTERY_TAXONOMY: TaxonomyTerm[] = [
  // ============================================================
  // Chemistry terms (7)
  // ============================================================
  {
    canonical: "VRLA",
    category: "chemistry",
    aliases: [
      "agm", "absorbed glass mat", "gel", "gel cell",
      "sealed lead-acid", "sealed lead acid", "sla",
      "valve-regulated", "valve regulated lead acid",
      "vrla",
    ],
    description: "Valve-Regulated Lead-Acid battery (includes AGM and Gel subtypes)",
    ieeeRef: "IEEE 485-2020 §4.2",
    mapTo: { field: "chemistry", value: "VRLA" },
  },
  {
    canonical: "LiFePO4",
    category: "chemistry",
    // Note: 'lithium' intentionally excluded — too ambiguous with 4 lithium chemistries
    // (LiFePO4, NMC, NCA, LTO). Typing 'lithium' now triggers fuzzy match returning all 4.
    aliases: [
      "lfp", "lithium iron phosphate", "lithium ferrophosphate",
      "lifepo", "lifepo4", "lithium iron", "lithium phosphate",
      "li-iron",
    ],
    description: "Lithium Iron Phosphate battery",
    mapTo: { field: "chemistry", value: "LiFePO4" },
  },
  {
    canonical: "VLA",
    category: "chemistry",
    aliases: [
      "vented lead-acid", "vented lead acid", "flooded",
      "wet cell", "flooded lead-acid", "flooded lead acid",
      "vla", "open lead-acid",
    ],
    description: "Vented Lead-Acid (flooded) battery",
    ieeeRef: "IEEE 485-2020 §4.1",
    mapTo: { field: "chemistry", value: "VLA" },
  },
  {
    canonical: "NiCd",
    category: "chemistry",
    aliases: [
      "nickel cadmium", "nicad", "ni-cd", "nickel-cadmium",
      "nicd", "nickel cd",
    ],
    description: "Nickel-Cadmium battery",
    mapTo: { field: "chemistry", value: "NiCd" },
  },
  {
    canonical: "Li-ion NMC",
    category: "chemistry",
    aliases: [
      "nmc", "lithium nickel manganese cobalt", "li-nmc",
      "nickel manganese cobalt", "lithium nmc",
    ],
    description: "Lithium Nickel Manganese Cobalt Oxide — high energy density, common in ESS",
  },
  {
    canonical: "Li-ion NCA",
    category: "chemistry",
    aliases: [
      "nca", "lithium nickel cobalt aluminum", "li-nca",
      "nickel cobalt aluminum",
    ],
    description: "Lithium Nickel Cobalt Aluminum Oxide — high specific energy",
  },
  {
    canonical: "Li-ion LTO",
    category: "chemistry",
    aliases: [
      "lto", "lithium titanate", "li-titanate",
      "li4ti5o12",
    ],
    description: "Lithium Titanate — fast charge/discharge, long cycle life, wide temperature range",
  },

  // ============================================================
  // Application terms (8)
  // ============================================================
  {
    canonical: "Substation",
    category: "application",
    aliases: [
      "power station", "electrical substation", "switchgear room",
      "power plant", "generating station", "utility",
      "substation", "switchgear",
    ],
    description: "Electrical substation DC auxiliary power",
    ieeeRef: "IEEE 485-2020 §1",
    mapTo: { field: "applicationType", value: "substation" },
  },
  {
    canonical: "Telecom",
    category: "application",
    aliases: [
      "telecommunications", "cell tower", "base station",
      "bts", "central office", "co", "telecom",
      "telco", "mobile tower",
    ],
    description: "Telecommunications backup power",
    mapTo: { field: "applicationType", value: "telecom" },
  },
  {
    canonical: "UPS",
    category: "application",
    aliases: [
      "uninterruptible power supply", "data center", "datacentre",
      "data centre", "server room", "it room", "computer room",
      "ups", "uninterruptible",
    ],
    description: "Uninterruptible Power Supply systems",
    mapTo: { field: "applicationType", value: "ups" },
  },
  {
    canonical: "Industrial",
    category: "application",
    aliases: [
      "factory", "manufacturing", "mining", "process control",
      "petrochemical", "oil and gas", "oil & gas",
      "industrial", "heavy industry",
    ],
    description: "Industrial process backup power",
    mapTo: { field: "applicationType", value: "industrial" },
  },
  {
    canonical: "Renewable",
    category: "application",
    aliases: [
      "solar", "wind", "photovoltaic", "pv", "wind farm",
      "solar farm", "energy storage", "ess", "bess",
      "renewable", "renewables", "battery storage",
    ],
    description: "Renewable energy storage systems",
    mapTo: { field: "applicationType", value: "renewable" },
  },
  {
    canonical: "Marine",
    category: "application",
    aliases: [
      "marine", "maritime", "offshore", "ship", "vessel",
      "boat", "naval", "offshore platform",
    ],
    description: "Marine and offshore battery systems",
  },
  {
    canonical: "Railway",
    category: "application",
    aliases: [
      "railway", "rail", "transit", "metro", "subway",
      "locomotive", "signaling", "train",
    ],
    description: "Railway signaling and traction battery systems",
  },
  {
    canonical: "Emergency Lighting",
    category: "application",
    aliases: [
      "emergency lighting", "emergency light", "exit sign",
      "egress lighting", "emergency luminaire",
    ],
    description: "Emergency and exit lighting backup power",
  },

  // ============================================================
  // Voltage class terms (7)
  // ============================================================
  {
    canonical: "12V",
    category: "voltage_class",
    aliases: ["12v", "12 volt", "12 volts", "12vdc"],
    description: "12V DC system — small UPS, emergency lighting, vehicle",
    mapTo: { field: "systemVoltage", value: "12" },
  },
  {
    canonical: "24V",
    category: "voltage_class",
    aliases: ["24v", "24 volt", "24 volts", "24vdc"],
    description: "24V DC system — small telecom, control systems",
    mapTo: { field: "systemVoltage", value: "24" },
  },
  {
    canonical: "48V",
    category: "voltage_class",
    aliases: ["48v", "48 volt", "48 volts", "48vdc"],
    description: "48V DC system — telecom standard",
    mapTo: { field: "systemVoltage", value: "48" },
  },
  {
    canonical: "110V",
    category: "voltage_class",
    aliases: ["110v", "110 volt", "110 volts", "110vdc"],
    description: "110V DC system — European substation standard",
    mapTo: { field: "systemVoltage", value: "110" },
  },
  {
    canonical: "125V",
    category: "voltage_class",
    aliases: ["125v", "125 volt", "125 volts", "125vdc"],
    description: "125V DC system — US substation standard",
    mapTo: { field: "systemVoltage", value: "125" },
  },
  {
    canonical: "250V",
    category: "voltage_class",
    aliases: ["250v", "250 volt", "250 volts", "250vdc"],
    description: "250V DC system — large substations",
    mapTo: { field: "systemVoltage", value: "250" },
  },
  {
    canonical: "480V",
    category: "voltage_class",
    aliases: ["480v", "480 volt", "480 volts", "480vdc", "high voltage dc"],
    description: "480V DC system — large UPS, industrial, high-power applications",
    mapTo: { field: "systemVoltage", value: "480" },
  },

  // ============================================================
  // Form factor terms (6)
  // ============================================================
  {
    canonical: "2V Cell",
    category: "form_factor",
    aliases: ["2v cell", "2v cells", "single cell", "2 volt cell"],
    description: "Individual 2V cells — assembled into strings for any voltage",
    mapTo: { field: "formFactor", value: "2v_cell" },
  },
  {
    canonical: "6V Block",
    category: "form_factor",
    aliases: ["6v block", "6v battery", "6 volt block", "6v monobloc"],
    description: "6V monobloc battery (3 cells)",
    mapTo: { field: "formFactor", value: "6v_block" },
  },
  {
    canonical: "12V Block",
    category: "form_factor",
    aliases: ["12v block", "12v battery", "12 volt block", "12v monobloc"],
    description: "12V monobloc battery (6 cells)",
    mapTo: { field: "formFactor", value: "12v_block" },
  },
  {
    canonical: "Rack-Mount",
    category: "form_factor",
    aliases: [
      "rack mount", "rack-mount", "rack mounted", "19 inch rack",
      "23 inch rack", "rack battery", "rack module",
    ],
    description: "Rack-mounted battery module — fits standard 19\" or 23\" racks",
    mapTo: { field: "formFactor", value: "rack_mount" },
  },
  {
    canonical: "Cabinet",
    category: "form_factor",
    aliases: [
      "cabinet", "battery cabinet", "enclosed cabinet",
      "nema cabinet", "outdoor cabinet",
    ],
    description: "Self-contained battery cabinet with integrated ventilation",
    mapTo: { field: "formFactor", value: "cabinet" },
  },
  {
    canonical: "Front-Terminal",
    category: "form_factor",
    aliases: [
      "front terminal", "front-terminal", "front access",
      "front-access", "ft battery",
    ],
    description: "Front-terminal design — terminals accessible from front for space-efficient racking",
    mapTo: { field: "formFactor", value: "front_terminal" },
  },

  // ============================================================
  // Compliance/standards terms (8)
  // ============================================================
  {
    canonical: "IEEE 485",
    category: "compliance",
    aliases: [
      "ieee 485", "ieee485", "ieee-485",
      "battery sizing", "sizing standard",
    ],
    description: "IEEE 485 — Recommended Practice for Sizing Lead-Acid Batteries for Stationary Applications",
    ieeeRef: "IEEE 485-2020",
  },
  {
    canonical: "IEEE 484",
    category: "compliance",
    aliases: [
      "ieee 484", "ieee484", "ieee-484",
      "installation standard",
    ],
    description: "IEEE 484 — Recommended Practice for Installation Design and Installation of Vented Lead-Acid Batteries",
    ieeeRef: "IEEE 484-2019",
  },
  {
    canonical: "EN 50272-2",
    category: "compliance",
    aliases: [
      "en 50272-2", "en50272", "en 50272",
      "hydrogen venting", "h2 venting", "ventilation standard",
    ],
    description: "EN 50272-2 — Safety requirements for secondary batteries — Part 2: Stationary batteries",
  },
  {
    canonical: "NEC 480",
    category: "compliance",
    aliases: [
      "nec 480", "nec480", "nec article 480",
      "national electrical code 480",
    ],
    description: "NEC Article 480 — Storage Batteries",
    ieeeRef: "NEC 2023 Article 480",
  },
  {
    canonical: "IEC 62485",
    category: "compliance",
    aliases: [
      "iec 62485", "iec62485", "iec-62485",
      "battery safety standard",
    ],
    description: "IEC 62485 — Safety requirements for secondary batteries and battery installations",
    ieeeRef: "IEC 62485-2:2010",
  },
  {
    canonical: "UL 1973",
    category: "compliance",
    aliases: [
      "ul 1973", "ul1973", "ul-1973",
      "battery safety certification",
    ],
    description: "UL 1973 — Standard for Batteries for Use in Stationary and Motive Auxiliary Power Applications",
  },
  {
    canonical: "IEEE 1635",
    category: "compliance",
    aliases: [
      "ieee 1635", "ieee1635", "ieee-1635",
      "ventilation guide", "battery room ventilation",
    ],
    description: "IEEE 1635/ASHRAE 21 — Guide for the Ventilation and Thermal Management of Batteries for Stationary Applications",
    ieeeRef: "IEEE 1635-2022",
  },
  {
    canonical: "IEEE 1187",
    category: "compliance",
    aliases: [
      "ieee 1187", "ieee1187", "ieee-1187",
      "vrla installation",
    ],
    description: "IEEE 1187 — Recommended Practice for Installation Design and Installation of VRLA Batteries",
    ieeeRef: "IEEE 1187-2013",
  },

  // ============================================================
  // Environment terms (5)
  // ============================================================
  {
    canonical: "Cold Environment",
    category: "environment",
    aliases: [
      "cold", "freezing", "sub-zero", "arctic",
      "cold climate", "low temperature", "winter",
    ],
    description: "Operating temperatures below 0°C — capacity derating required",
    mapTo: { field: "temperaturePreset", value: "cold" },
  },
  {
    canonical: "Hot Environment",
    category: "environment",
    aliases: [
      "hot", "tropical", "high temperature", "desert",
      "hot climate", "extreme heat",
    ],
    description: "Operating temperatures above 40°C — accelerated aging, reduced battery life",
    mapTo: { field: "temperaturePreset", value: "hot" },
  },
  {
    canonical: "Outdoor",
    category: "environment",
    aliases: [
      "outdoor", "outdoors", "outside", "exposed",
      "weatherproof", "ip65",
    ],
    description: "Outdoor installation — requires environmental protection",
  },
  {
    canonical: "Seismic Zone",
    category: "environment",
    aliases: [
      "seismic", "earthquake zone", "seismic zone",
      "earthquake-prone", "high seismic",
    ],
    description: "Seismic zone installation — requires seismic bracing per IEEE 693/IBC",
    ieeeRef: "IEEE 693",
  },
  {
    canonical: "Corrosive",
    category: "environment",
    aliases: [
      "corrosive", "corrosive environment", "chemical exposure",
      "salt spray", "coastal", "salt air",
    ],
    description: "Corrosive atmosphere — requires corrosion-resistant enclosures and coatings",
  },

  // ============================================================
  // Electrical parameters terms (10) — NEW category
  // ============================================================
  {
    canonical: "Ampere-Hour",
    category: "electrical_params",
    aliases: [
      "ah", "ampere-hour", "ampere hour", "amp-hour",
      "amp hour", "battery capacity",
    ],
    description: "Battery capacity measured in ampere-hours (Ah) — charge a battery can deliver over time",
    ieeeRef: "IEEE 485-2020 §3",
  },
  {
    canonical: "C-Rate",
    category: "electrical_params",
    aliases: [
      "c-rate", "c rate", "charge rate", "discharge rate",
      "c/10", "c/8", "c/5", "c/3", "1c",
    ],
    description: "Rate of charge or discharge relative to battery capacity (1C = full capacity in 1 hour)",
  },
  {
    canonical: "Depth of Discharge",
    category: "electrical_params",
    aliases: [
      "dod", "depth of discharge", "discharge depth",
      "depth-of-discharge",
    ],
    description: "Percentage of battery capacity that has been discharged (0-100%)",
  },
  {
    canonical: "State of Charge",
    category: "electrical_params",
    aliases: [
      "soc", "state of charge", "charge state",
      "state-of-charge", "remaining charge",
    ],
    description: "Percentage of battery capacity remaining (100% = fully charged)",
  },
  {
    canonical: "Float Voltage",
    category: "electrical_params",
    aliases: [
      "float voltage", "float charge", "trickle charge",
      "maintenance charge", "standby voltage",
    ],
    description: "Constant voltage applied to maintain battery at full charge in standby",
    ieeeRef: "IEEE 485-2020 §4.3",
  },
  {
    canonical: "Equalize Voltage",
    category: "electrical_params",
    aliases: [
      "equalize voltage", "equalization voltage", "equalizing charge",
      "equalize charge", "boost charge",
    ],
    description: "Higher-than-float voltage applied periodically to balance cell voltages",
    ieeeRef: "IEEE 485-2020 §4.4",
  },
  {
    canonical: "End-of-Discharge Voltage",
    category: "electrical_params",
    aliases: [
      "eodv", "end of discharge voltage", "end-of-discharge",
      "cutoff voltage", "minimum voltage", "final voltage",
    ],
    description: "Minimum allowable cell/battery voltage during discharge — below this risks damage",
    // No ieeeRef: the prior citation here was a misattribution (ADR-017 §3.11.1).
    // ADR-019 ruling (a) keys EODV to duty profile / application class, not a
    // standard clause — no replacement citation is admissible (EBATT-457 Sprint 4).
  },
  {
    canonical: "Internal Resistance",
    category: "electrical_params",
    aliases: [
      "internal resistance", "cell resistance", "battery impedance",
      "dc resistance", "ir", "ohmic resistance",
    ],
    description: "Opposition to current flow within the battery — increases with age, affects voltage drop under load",
  },
  {
    canonical: "Self-Discharge Rate",
    category: "electrical_params",
    aliases: [
      "self-discharge", "self discharge", "shelf discharge",
      "standby loss", "capacity loss rate",
    ],
    description: "Rate at which a battery loses charge when not connected to a load — typically %/month",
  },
  {
    canonical: "Temperature Coefficient",
    category: "electrical_params",
    aliases: [
      "temperature coefficient", "temp coefficient", "voltage temp coefficient",
      "capacity derating", "temperature derating",
    ],
    description: "Change in battery capacity or voltage per degree Celsius — used for temperature compensation",
    ieeeRef: `IEEE 485-2020 ${IEEE485_TEMPERATURE_CLAUSE}`,
  },

  // ============================================================
  // Safety terms (7) — NEW category
  // ============================================================
  {
    canonical: "Thermal Runaway",
    category: "safety",
    aliases: [
      "thermal runaway", "thermal event", "cell thermal runaway",
      "battery fire", "thermal propagation",
    ],
    description: "Uncontrolled exothermic chain reaction in a cell — catastrophic failure mode for lithium-ion",
    ieeeRef: "UL 9540A",
  },
  {
    canonical: "Arc Flash",
    category: "safety",
    aliases: [
      "arc flash", "arc blast", "electrical arc",
      "arc hazard", "arc flash hazard",
    ],
    description: "Explosive release of energy from an electric arc — PPE and clearance distances required",
    ieeeRef: "NFPA 70E",
  },
  {
    canonical: "Hydrogen Detection",
    category: "safety",
    aliases: [
      "hydrogen detection", "h2 detection", "hydrogen sensor",
      "h2 sensor", "hydrogen monitor", "gas detector",
    ],
    description: "Monitoring for hydrogen gas evolved during battery charging — explosive at 4% concentration",
    ieeeRef: "IEEE 1635-2022",
  },
  {
    canonical: "Spill Containment",
    category: "safety",
    aliases: [
      "spill containment", "acid containment", "electrolyte containment",
      "secondary containment", "spill tray",
    ],
    description: "System to contain electrolyte spills from vented lead-acid batteries",
  },
  {
    canonical: "Fire Suppression",
    category: "safety",
    aliases: [
      "fire suppression", "fire protection", "battery fire suppression",
      "clean agent", "sprinkler",
    ],
    description: "Fire suppression systems for battery rooms — clean agent or water-based per battery type",
    ieeeRef: "NFPA 855",
  },
  {
    canonical: "PPE",
    category: "safety",
    aliases: [
      "ppe", "personal protective equipment", "safety gear",
      "acid-resistant gloves", "face shield", "safety goggles",
    ],
    description: "Personal Protective Equipment required for battery maintenance — acid-resistant gloves, face shield, apron",
  },
  {
    canonical: "Lockout/Tagout",
    category: "safety",
    aliases: [
      "lockout tagout", "loto", "lockout/tagout",
      "lock out tag out", "energy isolation",
    ],
    description: "Procedure to ensure batteries are safely disconnected before maintenance",
    ieeeRef: "OSHA 29 CFR 1910.147",
  },

  // ============================================================
  // Testing terms (7) — NEW category
  // ============================================================
  {
    canonical: "Capacity Test",
    category: "testing",
    aliases: [
      "capacity test", "discharge test", "performance test",
      "rated capacity test", "full discharge test",
    ],
    description: "Test to verify a battery can deliver its rated capacity — discharge at constant rate to EODV",
    ieeeRef: "IEEE 450-2010 §7",
  },
  {
    canonical: "Impedance Test",
    category: "testing",
    aliases: [
      "impedance test", "impedance measurement", "ohmic test",
      "internal resistance test", "ac impedance",
    ],
    description: "Non-invasive test measuring cell impedance to detect degradation trends",
    ieeeRef: "IEEE 1188-2005",
  },
  {
    canonical: "Load Test",
    category: "testing",
    aliases: [
      "load test", "load bank test", "duty cycle test",
      "load profile test",
    ],
    description: "Test simulating actual load profile to verify battery meets duty cycle requirements",
    ieeeRef: "IEEE 485-2020 §6",
  },
  {
    canonical: "Acceptance Test",
    category: "testing",
    aliases: [
      "acceptance test", "acceptance testing", "initial capacity test",
      "new battery test",
    ],
    description: "Initial test to verify a new battery meets manufacturer specifications before service",
    ieeeRef: "IEEE 450-2010 §6",
  },
  {
    canonical: "Commissioning",
    category: "testing",
    aliases: [
      "commissioning", "battery commissioning", "system commissioning",
      "startup", "initial startup",
    ],
    description: "Complete process of installing, testing, and placing a battery system in service",
  },
  {
    canonical: "Factory Acceptance Test",
    category: "testing",
    aliases: [
      "factory acceptance test", "fat", "factory test",
      "manufacturer test",
    ],
    description: "Testing performed at manufacturer facility before shipment",
  },
  {
    canonical: "Site Acceptance Test",
    category: "testing",
    aliases: [
      "site acceptance test", "sat", "field test",
      "on-site test", "installation test",
    ],
    description: "Testing performed at installation site after delivery and setup",
  },

  // ============================================================
  // Logistics terms (7) — NEW category
  // ============================================================
  {
    canonical: "Hazmat Shipping",
    category: "logistics",
    aliases: [
      "hazmat", "hazmat shipping", "dangerous goods",
      "dg shipping", "hazardous materials",
    ],
    description: "Hazardous materials shipping classification for batteries — varies by chemistry and state of charge",
  },
  {
    canonical: "UN 3480",
    category: "logistics",
    aliases: [
      "un3480", "un 3480", "un3481",
      "lithium battery shipping", "section ii",
    ],
    description: "UN 3480/3481 — UN classification for lithium-ion batteries in transport",
  },
  {
    canonical: "Freight Class",
    category: "logistics",
    aliases: [
      "freight class", "nmfc", "freight classification",
      "shipping class",
    ],
    description: "National Motor Freight Classification — determines shipping rates based on density and handling",
  },
  {
    canonical: "Pallet Weight",
    category: "logistics",
    aliases: [
      "pallet weight", "shipping weight", "gross weight",
      "crated weight", "packed weight",
    ],
    description: "Total weight of battery shipment including packaging and pallet — affects freight cost and handling",
  },
  {
    canonical: "Installation Clearance",
    category: "logistics",
    aliases: [
      "installation clearance", "access clearance", "maintenance clearance",
      "working clearance", "service clearance",
    ],
    description: "Required clearance space around battery installation for maintenance access and safety",
    ieeeRef: "IEEE 484-2019 §5",
  },
  {
    canonical: "Rigging",
    category: "logistics",
    aliases: [
      "rigging", "battery rigging", "crane lift",
      "forklift", "battery handling", "lifting",
    ],
    description: "Equipment and procedures for moving heavy batteries into position during installation",
  },
  {
    canonical: "Seismic Bracing",
    category: "logistics",
    aliases: [
      "seismic bracing", "seismic restraint", "earthquake bracing",
      "seismic rack", "battery restraint",
    ],
    description: "Mechanical restraints to prevent battery displacement during seismic events",
    ieeeRef: "IEEE 693-2018",
  },
];
