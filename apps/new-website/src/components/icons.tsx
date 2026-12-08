import type { SVGProps } from "react";

/**
 * Icons from the old site's inline SVG sprite, as plain components (no hooks, no 'use client'),
 * so Server and Client Components can both render them. All are decorative unless given a title by
 * the caller: aria-hidden by default.
 */
type IconProps = SVGProps<SVGSVGElement>;

const base = (props: IconProps): IconProps => ({ "aria-hidden": true, focusable: false, ...props });

/**
 * The MobPilot mark, from the designer's files (MobPilot-Design-System/6-Source/mobpilot-mark-geometry.json).
 * Do not redraw, recolour or rotate it. `gradientId` must be unique on the page (the gradient is
 * referenced by id). Same geometry as the desktop app (apps/desktop/src/renderer/brand/Logo.tsx).
 */
export function Logo({ gradientId = "mp-logo", ...props }: IconProps & { gradientId?: string }) {
  return (
    <svg viewBox="-11 0 264 264" {...base(props)}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="264" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#a156ff" />
          <stop offset="0.485" stopColor="#5000b1" />
          <stop offset="1" stopColor="#22004b" />
        </linearGradient>
      </defs>
      <path fill={`url(#${gradientId})`} d="M136.75 4.22L226.25 55.89A31.5 31.5 0 0 1 242 83.17L242 180.83A31.5 31.5 0 0 1 226.25 208.11L136.75 259.78A31.5 31.5 0 0 1 105.25 259.78L15.75 208.11A31.5 31.5 0 0 1 0 180.83L0 83.17A31.5 31.5 0 0 1 15.75 55.89L105.25 4.22A31.5 31.5 0 0 1 136.75 4.22Z" />
      <path fill="#fff" d="M18.5 76L121 135.18L223.5 76L223.5 196.5L176.75 223.49L176.75 150L121 182.19L65.25 150L65.25 223.49L18.5 196.5Z" />
    </svg>
  );
}

/**
 * The designer's outlined wordmark ("Mob" in Midnight Ink, "Pilot" in Electric Violet), cut from the
 * horizontal lockup. Give it the same height as the Logo beside it to keep the lockup's proportions.
 * Decorative: the link around it carries the name.
 */
export const Wordmark = (props: IconProps) => (
  <svg viewBox="52.3333 0 137 44" {...base(props)}>
    <path transform="translate(52.3333)" fill="#17132e" d="M2.242 34v-23.039h3.899l7.617 15.297 7.617-15.297h3.906v23.039h-4.062v-13.758l-6.688 13.758h-1.539l-6.687-13.758v13.758zM36.736 34.477q-2.61 0-4.578-1.164-1.969-1.172-3.063-3.227-1.094-2.055-1.094-4.727 0-2.703 1.117-4.757 1.125-2.055 3.086-3.204 1.969-1.156 4.532-1.156 2.609 0 4.586 1.172 1.976 1.164 3.078 3.219 1.101 2.055 1.101 4.726 0 2.688-1.109 4.743-1.109 2.054-3.086 3.218-1.977 1.157-4.57 1.157zM36.736 30.414q2.093 0 3.125-1.414 1.039-1.414 1.039-3.641 0-2.304-1.055-3.679-1.047-1.375-3.109-1.375-1.422 0-2.336 .64-.914 .641-1.352 1.782-.437 1.132-.437 2.632 0 2.321 1.047 3.688 1.046 1.367 3.078 1.367zM56.703 34.477q-2.578 0-4.305-1.196-1.726-1.203-2.601-3.265-.868-2.063-.868-4.657 0-2.593 .86-4.656 .867-2.062 2.547-3.258 1.679-1.203 4.14-1.203 2.485 0 4.321 1.188 1.843 1.179 2.859 3.234 1.016 2.055 1.016 4.695 0 2.594-1 4.657-1 2.062-2.797 3.265-1.789 1.196-4.172 1.196zM48.195 34v-23.039h4.383v11.195h-.547v11.844zM56 30.609q1.406 0 2.304-.703 .899-.703 1.329-1.898 .429-1.195 .429-2.649 0-1.437-.445-2.625-.445-1.195-1.383-1.906-.937-.719-2.391-.719-1.367 0-2.21 .657-.836 .656-1.219 1.843-.383 1.18-.383 2.75 0 1.571 .383 2.758 .383 1.18 1.258 1.836 .875 .656 2.328 .656z" />
    <path transform="translate(118.3333)" fill="#6a00f4" d="M2.242 34v-23.039h9.727q.336 0 .898 .023 .571 .024 1.024 .102 2.062 .32 3.382 1.359 1.321 1.039 1.946 2.618 .625 1.578 .625 3.515 0 1.938-.633 3.516-.633 1.57-1.953 2.609-1.32 1.039-3.367 1.36-.453 .062-1.032 .101-.57 .031-.89 .031h-5.375v7.805zM6.594 22.125h5.179q.336 0 .735-.031 .406-.031 .742-.125 .875-.242 1.352-.805 .484-.57 .664-1.266 .187-.695 .187-1.32 0-.625-.187-1.32-.18-.695-.664-1.266-.477-.57-1.352-.804-.336-.102-.742-.133-.399-.032-.735-.032h-5.179zM22.563 14.32v-3.843h4.351v3.843zM22.563 34v-17.281h4.351v17.281zM31.235 34v-23.523h4.351v23.523zM47.36 34.477q-2.61 0-4.578-1.164-1.969-1.172-3.063-3.227-1.094-2.055-1.094-4.727 0-2.703 1.118-4.757 1.125-2.055 3.085-3.204 1.969-1.156 4.532-1.156 2.609 0 4.586 1.172 1.976 1.164 3.078 3.219 1.101 2.055 1.101 4.726 0 2.688-1.109 4.743-1.109 2.054-3.086 3.218-1.977 1.157-4.57 1.157zM47.36 30.414q2.093 0 3.125-1.414 1.039-1.414 1.039-3.641 0-2.304-1.055-3.679-1.047-1.375-3.109-1.375-1.422 0-2.336 .64-.914 .641-1.352 1.782-.437 1.132-.437 2.632 0 2.321 1.047 3.688 1.046 1.367 3.078 1.367zM69.217 34q-1.796 .336-3.515 .297-1.719-.039-3.07-.609-1.352-.571-2.055-1.829-.641-1.187-.672-2.406-.031-1.226-.031-2.781v-14.75h4.351v14.492q0 1.008 .024 1.82 .023 .805 .328 1.289 .578 .907 1.836 .993 1.265 .078 2.804-.133zM56.928 20.078v-3.359h12.289v3.359z" />
  </svg>
);

const stroke = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const IconCheck = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M5 12.5l4.2 4.2L19 7" {...stroke} strokeWidth="2.4" />
  </svg>
);
/* Lucide icons from the MobPilot Design System (24 grid, 2px stroke, round caps): field prefixes,
   the back link and error messages. */
const lucide = { ...stroke, strokeWidth: 2 } as const;
export const IconFieldMail = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <rect width="20" height="16" x="2" y="4" rx="2" {...lucide} />
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" {...lucide} />
  </svg>
);
export const IconLock = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" {...lucide} />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" {...lucide} />
  </svg>
);
export const IconUser = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" {...lucide} />
    <circle cx="12" cy="7" r="4" {...lucide} />
  </svg>
);
export const IconBack = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="m15 18-6-6 6-6" {...lucide} />
  </svg>
);
export const IconCircleAlert = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <circle cx="12" cy="12" r="10" {...lucide} />
    <path d="M12 8v4M12 16h.01" {...lucide} />
  </svg>
);
export const IconMail = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M4 6.5h16v11H4z M4.5 7l7.5 6 7.5-6" {...stroke} strokeWidth="1.8" />
  </svg>
);
export const IconAlert = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M12 4l9 16H3z M12 10v4 M12 17v.5" {...stroke} strokeWidth="1.8" />
  </svg>
);
export const IconLink = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" {...stroke} strokeWidth="1.8" />
  </svg>
);
export const IconSignIn = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M14 4.5h4.5v15H14 M4.5 12h10 M11 8.5l3.5 3.5-3.5 3.5" {...stroke} strokeWidth="1.8" />
  </svg>
);
export const IconEye = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" {...stroke} strokeWidth="1.7" />
    <circle cx="12" cy="12" r="3" {...stroke} strokeWidth="1.7" />
  </svg>
);
export const IconEyeOff = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path
      d="M10.6 5.6A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4 M6.4 6.9C3.9 8.6 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9.5 9.5 0 0 0 4.4-1.1 M9.9 9.9a3 3 0 0 0 4.2 4.2 M3.5 3.5l17 17"
      {...stroke}
      strokeWidth="1.7"
    />
  </svg>
);
export const IconCalendar = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M4.5 6.5h15v13h-15z M4.5 10.5h15 M8.5 4v4 M15.5 4v4" {...stroke} strokeWidth="1.7" />
  </svg>
);
export const IconDevices = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M2.5 5.5h13v9h-13z M6 18.5h6 M9 14.5v4 M17.5 9h4v10.5h-4z M19.5 17.3v.01" {...stroke} strokeWidth="1.7" />
  </svg>
);
export const BrandAndroid = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path
      fill="currentColor"
      d="M18.4395 5.5586c-.675 1.1664-1.352 2.3318-2.0274 3.498-.0366-.0155-.0742-.0286-.1113-.043-1.8249-.6957-3.484-.8-4.42-.787-1.8551.0185-3.3544.4643-4.2597.8203-.084-.1494-1.7526-3.021-2.0215-3.4864a1.1451 1.1451 0 0 0-.1406-.1914c-.3312-.364-.9054-.4859-1.379-.203-.475.282-.7136.9361-.3886 1.5019 1.9466 3.3696-.0966-.2158 1.9473 3.3593.0172.031-.4946.2642-1.3926 1.0177C2.8987 12.176.452 14.772 0 18.9902h24c-.119-1.1108-.3686-2.099-.7461-3.0683-.7438-1.9118-1.8435-3.2928-2.7402-4.1836a12.1048 12.1048 0 0 0-2.1309-1.6875c.6594-1.122 1.312-2.2559 1.9649-3.3848.2077-.3615.1886-.7956-.0079-1.1191a1.1001 1.1001 0 0 0-.8515-.5332c-.5225-.0536-.9392.3128-1.0488.5449zm-.0391 8.461c.3944.5926.324 1.3306-.1563 1.6503-.4799.3197-1.188.0985-1.582-.4941-.3944-.5927-.324-1.3307.1563-1.6504.4727-.315 1.1812-.1086 1.582.4941zM7.207 13.5273c.4803.3197.5506 1.0577.1563 1.6504-.394.5926-1.1038.8138-1.584.4941-.48-.3197-.5503-1.0577-.1563-1.6504.4008-.6021 1.1087-.8106 1.584-.4941z"
    />
  </svg>
);
export const BrandJira = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path
      fill="currentColor"
      d="M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z"
    />
  </svg>
);
export const BrandClickUp = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path fill="currentColor" d="M2 18.439l3.69-2.828c1.961 2.56 4.044 3.739 6.363 3.739 2.307 0 4.33-1.166 6.203-3.704L22 18.405C19.298 22.065 15.941 24 12.053 24 8.178 24 4.788 22.078 2 18.439zM12.04 6.15l-6.568 5.66-3.036-3.52L12.055 0l9.543 8.296-3.05 3.509z" />
  </svg>
);

/* Landing page line icons (stroke from CSS: `.icon` in the landing styles). */
const line = (props: IconProps) => ({ viewBox: "0 0 24 24", ...base(props) });

export const IconArrow = (props: IconProps) => (
  <svg {...line(props)}>
    <path d="M4 12h15m-6-6 6 6-6 6" />
  </svg>
);
export const IconCloud = (props: IconProps) => (
  <svg {...line(props)}>
    <path d="M7 18h10a4.5 4.5 0 0 0 0-9 6 6 0 0 0-11.5-1A5.1 5.1 0 0 0 7 18Z" />
  </svg>
);
export const IconDownload = (props: IconProps) => (
  <svg {...line(props)}>
    <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
  </svg>
);
export const IconPhone = (props: IconProps) => (
  <svg {...line(props)}>
    <rect x="5" y="2" width="14" height="20" rx="4" fill="currentColor" fillOpacity=".1" />
    <path d="M10 5h4m-3 14h2" />
    <path d="m8 14 2-3 2 2 3-4" opacity=".75" />
  </svg>
);
export const IconWeb = (props: IconProps) => (
  <svg {...line(props)}>
    <rect x="2" y="4" width="20" height="16" rx="3" />
    <path d="M2 9h20M5 6.5h1" />
  </svg>
);
export const IconFile = (props: IconProps) => (
  <svg {...line(props)}>
    <path d="M6 2.5h7.5L19 8v11.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2Z" fill="currentColor" fillOpacity=".1" />
    <path d="M13 3v4a2 2 0 0 0 2 2h4M8 13h6m-6 4h4" />
  </svg>
);
export const IconTimer = (props: IconProps) => (
  <svg {...line(props)}>
    <circle cx="12" cy="14" r="7" fill="currentColor" fillOpacity=".1" />
    <path d="M9 2.5h6M12 4v3m0 3.5V14l2.5 1.5m2.5-8L19 6" />
  </svg>
);
export const IconPeople = (props: IconProps) => (
  <svg {...line(props)}>
    <circle cx="9" cy="8" r="3.5" fill="currentColor" fillOpacity=".12" />
    <path d="M2 20v-2a7 7 0 0 1 14 0v2zm14-15a3 3 0 0 1 0 6m2 2a5 5 0 0 1 4 5v2h-3" />
  </svg>
);
export const IconLayers = (props: IconProps) => (
  <svg {...line(props)}>
    <path d="m2 8 10-5 10 5-10 5z" fill="currentColor" fillOpacity=".12" />
    <path d="m3 12 9 4.5 9-4.5m-18 4 9 4.5 9-4.5" />
  </svg>
);
export const IconBuilding = (props: IconProps) => (
  <svg {...line(props)}>
    <rect x="5" y="3" width="14" height="18" rx="2" fill="currentColor" fillOpacity=".1" />
    <path d="M9 7h1m4 0h1M9 11h1m4 0h1m-4 10v-6h3v6" />
  </svg>
);
export const IconImage = (props: IconProps) => (
  <svg {...line(props)}>
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <path d="m4 17 5-6 4 4 2-2 5 5" />
    <circle cx="16" cy="8" r="1.4" />
  </svg>
);
export const IconBug = (props: IconProps) => (
  <svg {...line(props)}>
    <rect x="7" y="7" width="10" height="13" rx="5" />
    <path d="m9 7-2-3m8 3 2-3M7 11l-4-2m4 6H3m5 3-3 3m12-10 4-2m-4 6h4m-5 3 3 3m-7-11v7" />
  </svg>
);
