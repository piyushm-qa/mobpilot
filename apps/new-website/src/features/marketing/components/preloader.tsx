"use client";

import { useLayoutEffect, useRef } from "react";
import { BrandLoader } from "@/components/ui/brand-loader";
import s from "./preloader.module.css";

const ID = "mp-preloader";

/*
 * Runs while the browser parses a full page load, before the first paint and before React
 * hydrates (guides/preventing-flash-before-hydration.md). It lifts the cover once the page has
 * loaded: no sooner than 0.8 s into the visit, so it never just flickers, and no later than 4 s.
 * The cover is marked suppressHydrationWarning because the script sets attributes on it.
 */
const LIFT = `(() => {
  const el = document.getElementById("${ID}");
  if (!el) return;
  el.dataset.armed = "1";
  let lifted = false;
  const lift = () => { if (!lifted) { lifted = true; el.dataset.lifted = "1"; } };
  const loaded = () => setTimeout(lift, Math.max(0, 800 - performance.now()));
  if (document.readyState === "complete") loaded(); else addEventListener("load", loaded, { once: true });
  setTimeout(lift, Math.max(0, 4000 - performance.now()));
})();`;

/**
 * The landing page's preloader: the 3D loader covers the page while it loads. Without JavaScript
 * it is not shown; if the script fails, the cover lifts itself at 4 s (preloader.module.css).
 */
export function LandingPreloader() {
  const cover = useRef<HTMLDivElement>(null);

  // A client-side navigation renders this without running the script: the page is already
  // loaded, so the cover lifts before it paints.
  useLayoutEffect(() => {
    const el = cover.current;
    if (el && !el.dataset.armed) {
      el.dataset.instant = "1";
      el.dataset.lifted = "1";
    }
  }, []);

  return (
    <>
      <div id={ID} ref={cover} className={s.preloader} suppressHydrationWarning>
        <BrandLoader size={96} flat />
      </div>
      {/* text/plain on the client so React does not warn about rendering a script (same guide). */}
      <script
        type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: LIFT }}
      />
      <noscript>
        <style>{`#${ID} { display: none; }`}</style>
      </noscript>
    </>
  );
}
