"use client";
/**
 * Tenant brand context (DSC-PW-S1 / EBATT-585). The root layout mounts it only for a
 * branded tenant; outside it useTenantBrand() is null and consumers render the eBatt markup.
 */
import { createContext, useContext } from "react";
import type { TenantBrand } from "@/lib/api/tenant";

const TenantBrandContext = createContext<TenantBrand | null>(null);

type Props = { brand: TenantBrand; children: React.ReactNode };

export function TenantBrandProvider({ brand, children }: Props): React.ReactElement {
  return <TenantBrandContext.Provider value={brand}>{children}</TenantBrandContext.Provider>;
}

export function useTenantBrand(): TenantBrand | null {
  return useContext(TenantBrandContext);
}
