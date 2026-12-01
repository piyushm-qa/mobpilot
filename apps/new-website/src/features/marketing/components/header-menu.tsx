"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useHydrated } from "@/hooks/use-hydrated";
import s from "./landing.module.css";

/**
 * The small-screen menu button and the navigation it opens. Client leaf: the links themselves are
 * rendered on the server and passed in. The button stays hidden until this script runs, so without
 * JavaScript the navigation is simply always shown.
 */
export function HeaderMenu({ children }: { children: ReactNode }) {
  const ready = useHydrated();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const header = button.current?.closest("header");
    const onClick = (event: MouseEvent) => {
      if (header && !header.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen((wasOpen) => {
          if (wasOpen) button.current?.focus();
          return false;
        });
      }
    };
    document.addEventListener("click", onClick);
    header?.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      header?.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <>
      <button
        ref={button}
        className={s["menu-toggle"]}
        type="button"
        aria-expanded={open}
        aria-controls="main-nav"
        hidden={!ready}
        onClick={() => setOpen((value) => !value)}
      >
        Menu <span aria-hidden="true">☰</span>
      </button>
      <nav id="main-nav" className={s.nav} aria-label="Main navigation" onClick={() => setOpen(false)}>
        {children}
      </nav>
    </>
  );
}
