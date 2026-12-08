"use client";

import { Alert } from "antd";
import type { ReactNode } from "react";

/**
 * A form-level message in a live region that exists before the message does, so screen readers
 * announce it. Errors are `alert`, everything else `status`. The antd Alert inside drops its own
 * role to avoid a second announcement.
 */
export function FormMessage({
  tone,
  children,
  id,
  className,
}: {
  tone: "error" | "success" | "info" | "warning";
  children?: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div id={id} role={tone === "error" ? "alert" : "status"} className={className}>
      {children ? <Alert type={tone} title={children} role="none" showIcon /> : null}
    </div>
  );
}
