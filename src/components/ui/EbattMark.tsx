import React from "react";

type EbattMarkSize = "sm" | "md" | "lg";

const sizeMap: Record<EbattMarkSize, { box: string; text: string }> = {
  sm: { box: "w-3 h-3", text: "text-sm" },
  md: { box: "w-4 h-4", text: "text-base" },
  lg: { box: "w-6 h-6", text: "text-xl" },
};

interface EbattMarkProps {
  size?: EbattMarkSize;
  className?: string;
  as?: "div" | "span";
}

export function EbattMark({ size = "md", className = "", as: As = "span" }: EbattMarkProps) {
  const { box, text } = sizeMap[size];

  return (
    <As
      className={`inline-flex items-center gap-2 ${className}`.trim()}
      data-ebatt-size={size}
    >
      <span
        className={`${box} inline-flex items-center justify-center border border-rim/40 bg-bg-deep/40 shadow-[inset_0_0_8px_var(--rim-glow)] rounded-sm flex-shrink-0`}
        aria-hidden="true"
      />
      <span className={`font-display ${text} text-ink-bright`}>eBatt.ai</span>
    </As>
  );
}
