"use client";

import { useEffect, useState } from "react";

/**
 * A resend cooldown shown to the person. The API enforces its own cooldown; this one is display
 * only (auth-and-flows.md:186-187). Returns the seconds left and a function to start it.
 */
export function useCooldown(seconds: number) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);
  return { left, start: () => setLeft(seconds) };
}
