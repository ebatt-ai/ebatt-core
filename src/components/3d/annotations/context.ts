"use client";

import { createContext, useContext } from "react";
import { SpringValue } from "@react-spring/three";

export type SpringValues = {
  opacity: SpringValue<number>;
};

export const SpringContext = createContext<SpringValues>(null!);

export const useSharedSpring = (): SpringValues => {
  const context = useContext(SpringContext);
  if (!context) {
    throw new Error("useSharedSpring must be used within a SpringProvider");
  }
  return context;
};
