import type { ThemeConfig } from "antd";
import { colors, fontStacks, radii } from "./tokens.ts";

/**
 * Ant Design theme for the account pages, from the shared tokens. The theme owns antd's look
 * (variants.md:136); styles/antd-overrides.css holds only what tokens cannot express.
 *
 * antd runs without runtime CSS-in-JS: scripts/extract-antd-css.mts renders the components we use
 * with this theme at build time and writes styles/antd.generated.css. The fixed `cssVar.key` and
 * `hashed: false` make the class names in that file match the ones the components render.
 * Imports use the `.ts` extension so that script can load this file with Node directly.
 */
export const antdTheme: ThemeConfig = {
  hashed: false,
  cssVar: { key: "mp" },
  token: {
    colorPrimary: colors.accent,
    colorInfo: colors.accent,
    colorSuccess: colors.ok,
    colorError: colors.bad,
    colorWarning: colors.warn,
    colorLink: colors["accent-dark"],
    colorText: colors.ink,
    colorTextSecondary: colors.muted,
    colorTextTertiary: colors.faint,
    colorTextPlaceholder: "#a8a79f",
    colorBorder: colors.line,
    colorBorderSecondary: colors.line,
    colorBgContainer: "#ffffff",
    colorBgLayout: colors.page,
    // Message backgrounds from the old site; borders match, so alerts read as soft panels.
    colorSuccessBg: colors["ok-soft"],
    colorSuccessBorder: colors["ok-soft"],
    colorErrorBg: colors["bad-soft"],
    colorErrorBorder: colors["bad-soft"],
    colorInfoBg: colors["hi-soft"],
    colorInfoBorder: colors["hi-soft"],
    colorWarningBg: colors["warn-soft"],
    colorWarningBorder: colors["warn-soft"],
    fontFamily: fontStacks.body,
    fontSize: 16,
    lineHeight: 1.6,
    borderRadius: radii.control,
    borderRadiusLG: radii.card,
    controlHeight: 48,
    controlOutline: colors["hi-soft"],
    controlOutlineWidth: 3,
    motionDurationMid: "0.15s",
  },
  components: {
    Button: {
      fontWeight: 600,
      primaryShadow: "none",
      defaultShadow: "none",
      paddingInline: 18,
    },
    Input: {
      paddingBlock: 11,
      paddingInline: 14,
      hoverBorderColor: "#cfcec6",
      activeBorderColor: colors.accent,
      activeShadow: `0 0 0 3px ${colors["hi-soft"]}`,
    },
    Alert: {
      withDescriptionPadding: "12px 14px",
      defaultPadding: "12px 14px",
    },
    Checkbox: {
      controlInteractiveSize: 18,
    },
  },
};
