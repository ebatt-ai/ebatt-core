import React, { ReactNode } from "react";

type KickerColor = "ink" | "rim" | "warm";
type KickerTag = "div" | "span";

interface KickerProps {
  children: ReactNode;
  color?: KickerColor;
  as?: KickerTag;
}

const colorClasses: Record<KickerColor, string> = {
  ink: "text-ink",
  rim: "text-rim",
  warm: "text-warm",
};

export function Kicker({
  children,
  color = "rim",
  as: Tag = "div",
}: KickerProps) {
  return (
    <Tag
      className={[
        "font-mono text-xs uppercase tracking-wider",
        colorClasses[color],
      ].join(" ")}
    >
      {children}
    </Tag>
  );
}
