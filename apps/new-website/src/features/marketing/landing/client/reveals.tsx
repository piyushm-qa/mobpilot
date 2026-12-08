"use client";

import { useEffect } from "react";

/**
 * Below-the-fold groups ([data-reveal]) fade in as they enter, and [data-count] numbers count up.
 * Nothing moves with reduced motion; groups already in view are left alone.
 */
export function Reveals() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const frames: number[] = [];

    const countUp = (el: HTMLElement) => {
      const end = parseInt(el.dataset.count ?? "", 10);
      if (!Number.isFinite(end)) return;
      const t0 = performance.now();
      const tick = (t: number) => {
        const k = Math.min(1, Math.max(0, (t - t0) / 1200));
        el.textContent = String(Math.round(end * (1 - Math.pow(1 - k, 3))));
        if (k < 1) frames.push(requestAnimationFrame(tick));
      };
      el.textContent = "0";
      frames.push(requestAnimationFrame(tick));
    };
    const counter = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            countUp(entry.target as HTMLElement);
            counter.unobserve(entry.target);
          }
        }),
      { threshold: 0.6 }
    );
    document.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => {
      if (el.getBoundingClientRect().top > window.innerHeight) counter.observe(el);
    });

    const revealer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.remove("pending");
            revealer.unobserve(entry.target);
          }
        }),
      { threshold: 0, rootMargin: "0px 0px -12% 0px" }
    );
    const onFocus = (event: Event) => {
      const group = event.currentTarget as Element;
      group.classList.remove("pending");
      revealer.unobserve(group);
    };
    const groups = [...document.querySelectorAll<HTMLElement>("[data-reveal]")].filter((g) => g.getBoundingClientRect().top > window.innerHeight * 0.92);
    groups.forEach((group) => {
      group.classList.add("pending");
      revealer.observe(group);
      group.addEventListener("focusin", onFocus);
    });

    return () => {
      counter.disconnect();
      revealer.disconnect();
      frames.forEach((f) => cancelAnimationFrame(f));
      groups.forEach((group) => {
        group.removeEventListener("focusin", onFocus);
        group.classList.remove("pending");
      });
    };
  }, []);
  return null;
}
