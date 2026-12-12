import React, { ReactNode } from "react";

interface PlateProps {
  level: 1 | 2;
  accent?: "rim" | "warm";
  children: ReactNode;
  className?: string;
}

export function Plate({
  level,
  accent,
  children,
  className = "",
}: PlateProps) {
  return (
    <div
      className={[
        "rounded-none",
        level === 1
          ? "backdrop-blur-sm bg-surface border border-rim-hair"
          : "backdrop-blur bg-surface-deep border border-rim-hair-low shadow-rim",
        accent === "rim" ? "ring-1 ring-rim/30" : "",
        accent === "warm" ? "ring-1 ring-warm/30" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </div>
  );
}
