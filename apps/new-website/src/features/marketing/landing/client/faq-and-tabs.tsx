"use client";

import { useEffect } from "react";

/**
 * The FAQ (one answer open at a time, springy open in CSS) and the role tabs (a sliding indicator,
 * arrow keys, Home and End), on the server-rendered markup.
 */
export function FaqAndTabs() {
  useEffect(() => {
    const questions = [...document.querySelectorAll<HTMLButtonElement>(".q")];
    const onQuestion = (event: Event) => {
      const button = event.currentTarget as HTMLButtonElement;
      const opening = button.getAttribute("aria-expanded") !== "true";
      questions.forEach((q) => q.setAttribute("aria-expanded", q === button && opening ? "true" : "false"));
    };
    questions.forEach((q) => q.addEventListener("click", onQuestion));

    const tablist = document.getElementById("role-tabs");
    const tabs = tablist ? [...tablist.querySelectorAll<HTMLElement>(".tab")] : [];
    const indicator = tablist?.querySelector<HTMLElement>(".tab-ind");
    const moveIndicator = (tab: HTMLElement) => {
      if (!indicator) return;
      indicator.style.width = `${tab.offsetWidth}px`;
      indicator.style.height = `${tab.offsetHeight}px`;
      indicator.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
    };
    const current = () => tabs.find((t) => t.getAttribute("aria-selected") === "true") ?? tabs[0];
    const select = (tab: HTMLElement, focus?: boolean) => {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute("aria-selected", String(on));
        t.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(t.getAttribute("aria-controls") ?? "");
        if (panel) panel.hidden = !on;
      });
      moveIndicator(tab);
      if (focus) tab.focus();
    };
    const onTabClick = (event: Event) => select(event.currentTarget as HTMLElement);
    const onTabKey = (event: KeyboardEvent) => {
      const i = tabs.indexOf(event.currentTarget as HTMLElement);
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step) {
        event.preventDefault();
        select(tabs[(i + step + tabs.length) % tabs.length], true);
      } else if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        select(event.key === "Home" ? tabs[0] : tabs[tabs.length - 1], true);
      }
    };
    tabs.forEach((t) => {
      t.addEventListener("click", onTabClick);
      t.addEventListener("keydown", onTabKey);
    });
    const onResize = () => current() && moveIndicator(current());
    const frame = requestAnimationFrame(onResize);
    window.addEventListener("resize", onResize);
    void document.fonts?.ready.then(onResize);

    return () => {
      questions.forEach((q) => q.removeEventListener("click", onQuestion));
      tabs.forEach((t) => {
        t.removeEventListener("click", onTabClick);
        t.removeEventListener("keydown", onTabKey);
      });
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
    };
  }, []);
  return null;
}
