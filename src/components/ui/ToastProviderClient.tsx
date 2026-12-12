"use client";

import React, { type ReactNode } from "react";
import { ToastProvider } from "./ToastProvider";

export function ToastProviderClient({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
