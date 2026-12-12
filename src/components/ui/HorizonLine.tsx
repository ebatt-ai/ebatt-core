import React from "react";

interface HorizonLineProps {
  glow?: boolean;
  className?: string;
}

export function HorizonLine({ glow = true, className = "" }: HorizonLineProps) {
  return (
    <div
      aria-hidden="true"
      className={[
        "h-px w-full bg-rim/40",
        glow ? "shadow-rim-glow" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    />
  );
}
