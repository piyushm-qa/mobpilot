"use client";

import { useEffect } from "react";

/**
 * Smooth scrolling (lenis, loaded only on this page) and in-page links that stop 96px above their
 * section, under the header. Off with reduced motion: anchors then jump.
 */
export function SmoothScroll() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let lenis: { raf: (t: number) => void; scrollTo: (target: number | HTMLElement, o: { offset: number }) => void; destroy: () => void } | null = null;
    let frame = 0;
    let gone = false;
    if (!reduced) {
      void import("lenis").then(({ default: Lenis }) => {
        if (gone) return;
        lenis = new Lenis({ lerp: 0.1, smoothWheel: true });
        const raf = (t: number) => {
          lenis?.raf(t);
          frame = requestAnimationFrame(raf);
        };
        frame = requestAnimationFrame(raf);
      });
    }
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href^="#"]');
      if (!link) return;
      const id = link.getAttribute("href") ?? "";
      const target = id === "#top" ? document.body : document.querySelector<HTMLElement>(id);
      if (!target) return;
      event.preventDefault();
      if (lenis) lenis.scrollTo(id === "#top" ? 0 : target, { offset: -96 });
      else window.scrollTo({ top: id === "#top" ? 0 : target.getBoundingClientRect().top + window.scrollY - 96, behavior: reduced ? "auto" : "smooth" });
    };
    document.addEventListener("click", onClick);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      lenis?.destroy();
      document.removeEventListener("click", onClick);
    };
  }, []);
  return null;
}
