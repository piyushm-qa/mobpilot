"use client";

import { useEffect } from "react";

/**
 * Scroll-driven chrome: the header turns into a floating pill after 40px, the progress bar fills
 * with the page, and the 1300px app mock in the hero scales to fit its column.
 */
export function ScrollUi() {
  useEffect(() => {
    const head = document.getElementById("site-head");
    const bar = document.getElementById("progress");
    const mock = document.getElementById("mock");
    const mockScale = document.getElementById("mock-scale");

    const onScroll = () => {
      head?.classList.toggle("scrolled", window.scrollY > 40);
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (bar) bar.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0})`;
    };
    const fitMock = () => {
      if (!mock || !mockScale) return;
      const scale = Math.min(1.15, mockScale.clientWidth / mock.offsetWidth);
      mock.style.transform = `scale(${scale})`;
      mockScale.style.height = `${mock.offsetHeight * scale}px`;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", fitMock);
    onScroll();
    fitMock();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", fitMock);
    };
  }, []);
  return null;
}
