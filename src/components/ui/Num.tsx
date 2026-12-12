import React, { ReactNode } from "react";

type NumSize = "xs" | "sm" | "md" | "lg" | "xl";
type NumColor = "ink" | "ink-bright" | "rim" | "warm" | "fault";
type NumWeight = 400 | 500 | 600 | 700;

interface NumProps {
  children: ReactNode;
  size?: NumSize;
  color?: NumColor;
  weight?: NumWeight;
}

const sizeClasses: Record<NumSize, string> = {
  xs: "text-xs",
  sm: "text-sm",
  md: "text-base",
  lg: "text-lg",
  xl: "text-xl",
};

const colorClasses: Record<NumColor, string> = {
  ink: "text-ink",
  "ink-bright": "text-ink-bright",
  rim: "text-rim",
  warm: "text-warm",
  fault: "text-fault",
};

const weightClasses: Record<NumWeight, string> = {
  400: "font-normal",
  500: "font-medium",
  600: "font-semibold",
  700: "font-bold",
};

export function Num({
  children,
  size = "md",
  color = "ink",
  weight = 400,
}: NumProps) {
  return (
    <span
      className={[
        "font-mono tabular-nums",
        sizeClasses[size],
        colorClasses[color],
        weightClasses[weight],
      ].join(" ")}
    >
      {children}
    </span>
  );
}
