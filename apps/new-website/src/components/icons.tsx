import type { SVGProps } from "react";

/**
 * Icons from the old site's inline SVG sprite, as plain components (no hooks, no 'use client'),
 * so Server and Client Components can both render them. All are decorative unless given a title by
 * the caller: aria-hidden by default.
 */
type IconProps = SVGProps<SVGSVGElement>;

const base = (props: IconProps): IconProps => ({ "aria-hidden": true, focusable: false, ...props });

/** The MobPilot mark. `gradientId` must be unique on the page (the gradient is referenced by id). */
export function Logo({ gradientId = "mp-logo", ...props }: IconProps & { gradientId?: string }) {
  return (
    <svg viewBox="0 0 512 512" {...base(props)}>
      <defs>
        <linearGradient id={gradientId} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="#8f7bff" />
          <stop offset="0.55" stopColor="#5b6cff" />
          <stop offset="1" stopColor="#1fc8e6" />
        </linearGradient>
      </defs>
      <rect x="24" y="24" width="464" height="464" rx="116" fill={`url(#${gradientId})`} />
      <circle cx="256" cy="262" r="148" fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="16" />
      <g transform="rotate(38 256 262)">
        <path d="M256 128 L346 372 L256 320 L166 372 Z" fill="#fff" stroke="#fff" strokeWidth="26" strokeLinejoin="round" />
        <path d="M256 128 L256 320 L166 372 Z" fill="#c9d4ff" opacity="0.55" />
      </g>
      <circle cx="361" cy="367" r="21" fill="#fff" />
    </svg>
  );
}

const stroke = { fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const IconCheck = (props: IconProps) => (
  <svg viewBox="0 0 24 24" {...base(props)}>
    <path d="M5 12.5l4.2 4.2L19 7" {...stroke} strokeWidth="2.4" />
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
