"use client";

import { ConfigProvider } from "antd";
import type { ReactNode } from "react";
import { antdTheme } from "@/theme/antd-theme";

/**
 * The one client provider for Ant Design, rendered by app/(antd)/layout.tsx around the auth and
 * account pages only, so the landing page ships no antd JavaScript (server-client-boundary.md:180-199).
 *
 * Zero runtime: antd generates no CSS in the browser or on the server. Its styles come from
 * styles/antd.generated.css, built from the same theme (scripts/extract-antd-css.mts). This follows
 * "no runtime CSS-in-JS" (performance.md:175), and it lets these pages prerender as static HTML:
 * antd's runtime style cache reads the clock while rendering, which Cache Components rejects.
 *
 * No antd `App` wrapper (message, notification and modal hooks): nothing uses them yet, and their
 * portal code reads the clock when imported. Never use antd's static `message` or `Modal`
 * functions: they render outside the theme.
 */
const theme = { ...antdTheme, zeroRuntime: true };

export function AntdProvider({ children }: { children: ReactNode }) {
  return <ConfigProvider theme={theme}>{children}</ConfigProvider>;
}
