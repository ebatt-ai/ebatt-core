"use client";

import { useEffect, useRef } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useToast, type ToastVariant } from "./ToastProvider";

const VALID_VARIANTS = new Set<string>(["ok", "warn", "fault", "info"]);

export function ToastFromQuery() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    const variant = searchParams.get("toast");
    const rawTitle = searchParams.get("t");
    if (!variant || !VALID_VARIANTS.has(variant)) return;
    fired.current = true;
    const title = rawTitle ? decodeURIComponent(rawTitle) : "";
    toast[variant as ToastVariant](title);
    router.replace(pathname);
  }, []); // intentionally fires once on mount — fired guard prevents strict-mode double-invoke

  return null;
}
