"use client";

import { useState } from "react";
import EnergyEffects from "./EnergyEffects";

export default function EnergyEffectsReducedMotion() {
  const [reduced] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  return <EnergyEffects initialParams={reduced ? { opacity: 0.3 } : undefined} />;
}
