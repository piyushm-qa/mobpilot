import { useId } from 'react';
import wavesLight from './mobpilot-waves-light.svg';
import wavesDark from './mobpilot-waves-dark.svg';
import { MARK_HEX, MARK_M, MARK_WHITE } from './mark-paths';

/*
 * MobPilot logo, from the designer's files (MobPilot-Design-System/2-Logo and 6-Source).
 * The paths are the designer's own: do not redraw, recolour, rotate or add effects to them.
 * The one exception is the loader (Loader.tsx, logo3d.ts), which turns the unchanged mark in 3D.
 * - LogoMark: the hexagon M (min 16px). The mark is centred in a square box.
 * - LogoLockup: the horizontal lockup for product UI (min 96px wide).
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

const LOCKUP_HEX = 'M22.792 .703l14.916 8.612q.599 .346 1.088 .834 .488 .489 .834 1.088 .346 .598 .524 1.266 .179 .667 .179 1.359v16.276q0 .692-.179 1.359-.178 .668-.524 1.266-.346 .599-.834 1.088-.489 .488-1.088 .834l-14.916 8.612q-.599 .345-1.267 .524-.667 .179-1.358 .179-.692 0-1.359-.179-.668-.179-1.266-.524l-14.917-8.612q-.599-.346-1.087-.834-.489-.489-.835-1.088-.345-.598-.524-1.266-.179-.667-.179-1.359v-16.276q0-.692 .179-1.359 .179-.668 .524-1.266 .346-.599 .835-1.088 .488-.488 1.087-.834l14.917-8.612q.598-.345 1.266-.524 .667-.179 1.359-.179 .691 0 1.358 .179 .668 .179 1.267 .524z';
const LOCKUP_WHITE = 'M22.792 .703l14.916 8.612q.599 .346 1.088 .834 .488 .489 .834 1.088 .346 .598 .524 1.266 .179 .667 .179 1.359v16.276q0 .692-.179 1.359-.178 .668-.524 1.266-.346 .599-.834 1.088-.489 .488-1.088 .834l-14.916 8.612q-.599 .345-1.267 .524-.667 .179-1.358 .179-.692 0-1.359-.179-.668-.179-1.266-.524l-14.917-8.612q-.599-.346-1.087-.834-.489-.489-.835-1.088-.345-.598-.524-1.266-.179-.667-.179-1.359v-16.276q0-.692 .179-1.359 .179-.668 .524-1.266 .346-.599 .835-1.088 .488-.488 1.087-.834l14.917-8.612q.598-.345 1.266-.524 .667-.179 1.359-.179 .691 0 1.358 .179 .668 .179 1.267 .524zM3.083 12.667l17.084 9.863 17.083-9.863v20.083l-7.792 4.498v-12.248l-9.291 5.365-9.292-5.365v12.248l-7.792-4.498z';
const LOCKUP_M = 'M3.083 12.667l17.084 9.863 17.083-9.863v20.083l-7.792 4.498v-12.248l-9.291 5.365-9.292-5.365v12.248l-7.792-4.498z';
const LOCKUP_MOB = 'M2.242 34v-23.039h3.899l7.617 15.297 7.617-15.297h3.906v23.039h-4.062v-13.758l-6.688 13.758h-1.539l-6.687-13.758v13.758zM36.736 34.477q-2.61 0-4.578-1.164-1.969-1.172-3.063-3.227-1.094-2.055-1.094-4.727 0-2.703 1.117-4.757 1.125-2.055 3.086-3.204 1.969-1.156 4.532-1.156 2.609 0 4.586 1.172 1.976 1.164 3.078 3.219 1.101 2.055 1.101 4.726 0 2.688-1.109 4.743-1.109 2.054-3.086 3.218-1.977 1.157-4.57 1.157zM36.736 30.414q2.093 0 3.125-1.414 1.039-1.414 1.039-3.641 0-2.304-1.055-3.679-1.047-1.375-3.109-1.375-1.422 0-2.336 .64-.914 .641-1.352 1.782-.437 1.132-.437 2.632 0 2.321 1.047 3.688 1.046 1.367 3.078 1.367zM56.703 34.477q-2.578 0-4.305-1.196-1.726-1.203-2.601-3.265-.868-2.063-.868-4.657 0-2.593 .86-4.656 .867-2.062 2.547-3.258 1.679-1.203 4.14-1.203 2.485 0 4.321 1.188 1.843 1.179 2.859 3.234 1.016 2.055 1.016 4.695 0 2.594-1 4.657-1 2.062-2.797 3.265-1.789 1.196-4.172 1.196zM48.195 34v-23.039h4.383v11.195h-.547v11.844zM56 30.609q1.406 0 2.304-.703 .899-.703 1.329-1.898 .429-1.195 .429-2.649 0-1.437-.445-2.625-.445-1.195-1.383-1.906-.937-.719-2.391-.719-1.367 0-2.21 .657-.836 .656-1.219 1.843-.383 1.18-.383 2.75 0 1.571 .383 2.758 .383 1.18 1.258 1.836 .875 .656 2.328 .656z';
const LOCKUP_PILOT = 'M2.242 34v-23.039h9.727q.336 0 .898 .023 .571 .024 1.024 .102 2.062 .32 3.382 1.359 1.321 1.039 1.946 2.618 .625 1.578 .625 3.515 0 1.938-.633 3.516-.633 1.57-1.953 2.609-1.32 1.039-3.367 1.36-.453 .062-1.032 .101-.57 .031-.89 .031h-5.375v7.805zM6.594 22.125h5.179q.336 0 .735-.031 .406-.031 .742-.125 .875-.242 1.352-.805 .484-.57 .664-1.266 .187-.695 .187-1.32 0-.625-.187-1.32-.18-.695-.664-1.266-.477-.57-1.352-.804-.336-.102-.742-.133-.399-.032-.735-.032h-5.179zM22.563 14.32v-3.843h4.351v3.843zM22.563 34v-17.281h4.351v17.281zM31.235 34v-23.523h4.351v23.523zM47.36 34.477q-2.61 0-4.578-1.164-1.969-1.172-3.063-3.227-1.094-2.055-1.094-4.727 0-2.703 1.118-4.757 1.125-2.055 3.085-3.204 1.969-1.156 4.532-1.156 2.609 0 4.586 1.172 1.976 1.164 3.078 3.219 1.101 2.055 1.101 4.726 0 2.688-1.109 4.743-1.109 2.054-3.086 3.218-1.977 1.157-4.57 1.157zM47.36 30.414q2.093 0 3.125-1.414 1.039-1.414 1.039-3.641 0-2.304-1.055-3.679-1.047-1.375-3.109-1.375-1.422 0-2.336 .64-.914 .641-1.352 1.782-.437 1.132-.437 2.632 0 2.321 1.047 3.688 1.046 1.367 3.078 1.367zM69.217 34q-1.796 .336-3.515 .297-1.719-.039-3.07-.609-1.352-.571-2.055-1.829-.641-1.187-.672-2.406-.031-1.226-.031-2.781v-14.75h4.351v14.492q0 1.008 .024 1.82 .023 .805 .328 1.289 .578 .907 1.836 .993 1.265 .078 2.804-.133zM56.928 20.078v-3.359h12.289v3.359z';

export function LogoLockup({ height = 28, className }: { height?: number; className?: string }) {
  const id = useId().replace(/:/g, '');
  const [, , w, h] = '0 0 189.3333 44.0001'.split(' ').map(Number) as [number, number, number, number];
  return (
    <svg role="img" aria-label="MobPilot" height={height} width={(height * w) / h} viewBox="0 0 189.3333 44.0001" className={className}>
      <defs>
        <linearGradient id={`${id}lk`} x1="-1" x2="1" gradientUnits="userSpaceOnUse" gradientTransform="matrix(0 22 -20.166667 0 20.1667 22)">
          <stop offset="0" stopColor="#a156ff" />
          <stop offset="0.485" stopColor="#5000b1" />
          <stop offset="1" stopColor="#22004b" />
        </linearGradient>
      </defs>
      <g className="mp-logo-color">
        <path d={LOCKUP_HEX} fill={`url(#${id}lk)`} />
        <path d={LOCKUP_M} fill="#fff" />
      </g>
      <path className="mp-logo-white" d={LOCKUP_WHITE} fill="#fff" fillRule="evenodd" />
      <path transform="translate(52.3333)" d={LOCKUP_MOB} fill="var(--logo-mob)" />
      <path transform="translate(118.3333)" d={LOCKUP_PILOT} fill="var(--logo-pilot)" />
    </svg>
  );
}

/** The designer's brand waves, anchored to the bottom edge of their box, behind content. */
export function BrandWaves({ className }: { className?: string }) {
  return (
    <>
      <img src={wavesLight} alt="" aria-hidden="true" className={`mp-waves-light pointer-events-none object-cover object-bottom ${className ?? ''}`} />
      <img src={wavesDark} alt="" aria-hidden="true" className={`mp-waves-dark pointer-events-none object-cover object-bottom ${className ?? ''}`} />
    </>
  );
}
