import { useId } from 'react';
import { MARK_HEX, MARK_M, MARK_WHITE } from './mark-paths';

/*
 * MobPilot logo, from the designer's files (MobPilot-Design-System/2-Logo and 6-Source).
 * The paths are the designer's own: do not redraw, recolour, rotate or add effects to them.
 * The one exception is the loader (Loader.tsx, logo3d.ts), which turns the unchanged mark in 3D.
 * - LogoMark: the hexagon M (min 16px). The mark is centred in a square box.
 * - LogoLockup: the horizontal lockup for product UI (min 96px wide), with `inverse` for dark panels.
 * Light theme: the colour version (gradient mark, "Mob" in Midnight Ink, "Pilot" in Electric Violet).
 * Dark theme: the designer's white version (white mark with the M cut out, white wordmark), which
 * reads on dark surfaces where the gradient mark's deep purple would sink into the background.
 */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="-11 0 264 264" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={`${id}mp`} x1="0" y1="0" x2="0" y2="264" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#a156ff" />
          <stop offset="0.485" stopColor="#5000b1" />
          <stop offset="1" stopColor="#22004b" />
        </linearGradient>
      </defs>
      <g className="mp-logo-color">
        <path d={MARK_HEX} fill={`url(#${id}mp)`} />
        <path d={MARK_M} fill="#fff" />
      </g>
      <path className="mp-logo-white" d={MARK_WHITE} fill="#fff" fillRule="evenodd" />
    </svg>
  );
}

// The lockup and the brand waves are shared with the admin panel (packages/ui/src/brand/Logo.tsx).
export { BrandWaves, LogoLockup } from '@mobpilot/ui';
