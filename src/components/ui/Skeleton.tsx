import React from "react";

interface SkeletonProps {
  width?: string;
  height?: string;
  rounded?: "sm" | "pill";
  className?: string;
}

export function Skeleton({
  width = "100%",
  height = "1em",
  rounded = "sm",
  className = "",
}: SkeletonProps) {
  return (
    <div
      style={{ width, height }}
      className={[
        "relative overflow-hidden bg-rim-hair-low",
        rounded === "pill" ? "rounded-full" : "rounded-sm",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div
        className="absolute inset-0 bg-gradient-to-r from-transparent via-rim-soft to-transparent motion-safe:animate-shimmer"
        aria-hidden="true"
      />
    </div>
  );
}
