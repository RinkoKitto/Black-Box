"use client";

import type { ReactNode } from "react";

/* ── Alert ── */
export type AlertVariant = "default" | "success" | "danger" | "warning" | "info";

export function Alert({
  variant = "default",
  children,
  className,
}: {
  variant?: AlertVariant;
  children: ReactNode;
  className?: string;
}) {
  const cls = ["ui-alert"];
  if (className) cls.push(className);
  return (
    <div className={cls.join(" ")} data-variant={variant !== "default" ? variant : undefined}>
      {children}
    </div>
  );
}
