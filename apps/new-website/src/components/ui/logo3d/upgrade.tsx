"use client";

import { useEffect, useRef } from "react";

/**
 * Upgrades the BrandLoader around it to the 3D logo where WebGL works (logo3d.ts is loaded only
 * then). The CSS mark shows until the first 3D frame is drawn, and stays if WebGL is unavailable.
 */
export function Logo3DUpgrade() {
  const probe = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = probe.current?.closest<HTMLElement>(".mp-loader");
    if (!root || typeof WebGLRenderingContext === "undefined") return;
    let undo: (() => void) | undefined;
    let gone = false;
    import("./logo3d")
      .then(({ enhanceLoader }) => {
        if (!gone) undo = enhanceLoader(root);
      })
      .catch(() => {
        /* the CSS loader stays */
      });
    return () => {
      gone = true;
      undo?.();
    };
  }, []);
  return <span ref={probe} hidden />;
}
