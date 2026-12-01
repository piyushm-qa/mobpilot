"use client";

import { usePathname } from "next/navigation";

/**
 * The side panel's headline depends on the page (as on the old site). A client leaf so the panel can
 * live in the shared auth layout and keep its animation running between auth pages.
 */
const TRIAL_PAGES = new Set(["/signup", "/verify-email"]);

export function SideHeading() {
  const pathname = usePathname();
  return <h2>{TRIAL_PAGES.has(pathname) ? "Every requirement tested, with proof attached" : "Your whole QA team in one place"}</h2>;
}
