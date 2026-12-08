// Copied from apps/desktop/src/renderer/brand/mark-paths.ts by scripts/brand-loader.mjs: edit that file, then run the script.
/*
 * The MobPilot mark's paths, from the designer's files (MobPilot-Design-System/2-Logo and 6-Source).
 * Box 242 × 264, y pointing down. Do not redraw them.
 * Logo.tsx draws them; logo3d.ts extrudes them into the 3D loader; scripts/brand-loader.mjs reads
 * them for the CSS loader and copies this file to the Next.js site.
 */
/** The outer hexagon alone. */
export const MARK_HEX = 'M136.75 4.22L226.25 55.89A31.5 31.5 0 0 1 242 83.17L242 180.83A31.5 31.5 0 0 1 226.25 208.11L136.75 259.78A31.5 31.5 0 0 1 105.25 259.78L15.75 208.11A31.5 31.5 0 0 1 0 180.83L0 83.17A31.5 31.5 0 0 1 15.75 55.89L105.25 4.22A31.5 31.5 0 0 1 136.75 4.22Z';
/** The hexagon with the M cut out (fill-rule evenodd): the designer's white version. */
export const MARK_WHITE = 'M136.75 4.22L226.25 55.89A31.5 31.5 0 0 1 242 83.17L242 180.83A31.5 31.5 0 0 1 226.25 208.11L136.75 259.78A31.5 31.5 0 0 1 105.25 259.78L15.75 208.11A31.5 31.5 0 0 1 0 180.83L0 83.17A31.5 31.5 0 0 1 15.75 55.89L105.25 4.22A31.5 31.5 0 0 1 136.75 4.22ZM18.5 76L121 135.18L223.5 76L223.5 196.5L176.75 223.49L176.75 150L121 182.19L65.25 150L65.25 223.49L18.5 196.5Z';
/** The M alone. */
export const MARK_M = 'M18.5 76L121 135.18L223.5 76L223.5 196.5L176.75 223.49L176.75 150L121 182.19L65.25 150L65.25 223.49L18.5 196.5Z';
