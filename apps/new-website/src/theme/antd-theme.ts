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
    colorSuccess: colors["ok-solid"],
    colorError: colors["bad-solid"],
    colorWarning: colors["warn-solid"],
    colorLink: colors["accent-dark"],
    colorText: colors.ink,
    colorTextSecondary: colors.muted,
    colorTextTertiary: colors.faint,
    colorTextPlaceholder: colors.faint,
    colorBorder: colors["line-strong"],
    colorBorderSecondary: colors.line,
    colorBgContainer: colors.panel,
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
    fontSize: 14,
    lineHeight: 1.5,
    borderRadius: radii.control,
    borderRadiusLG: radii.card,
    controlHeight: 44,
    controlHeightLG: 48,
    controlOutline: colors.hi,
    controlOutlineWidth: 3,
    motionDurationMid: "0.15s",
  },
  components: {
    Button: {
      fontWeight: 600,
      primaryShadow: "none",
      defaultShadow: "none",
      paddingInline: 18,
      // Design system: buttons keep the 10px control radius at every size (antd would use 20 for large).
      borderRadiusLG: 10,
      borderRadiusSM: 8,
    },
    Input: {
      // 14px text at 1.5 line height: 10.5 + 21 + 10.5 + 2 = the design system's 44px field.
      paddingBlock: 10.5,
      paddingInline: 12,
      hoverBorderColor: colors.disabled,
      activeBorderColor: colors.accent,
      // Design system: focus is a 2px violet stroke (1px border + 1px shadow), no separate ring.
      activeShadow: `0 0 0 1px ${colors.accent}`,
      errorActiveShadow: `0 0 0 1px ${colors["bad-solid"]}`,
    },
    Alert: {
      withDescriptionPadding: "12px 16px",
      defaultPadding: "12px 16px",
      borderRadiusLG: 12,
    },
    Checkbox: {
      controlInteractiveSize: 18,
    },
  },
};
