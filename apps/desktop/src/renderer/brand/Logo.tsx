import { useId } from 'react';

/** The MobPilot mark: navigation arrow inside an orbit on a violet→cyan squircle. */
export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}bg`} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0" stopColor="#8f7bff" />
          <stop offset="0.55" stopColor="#5b6cff" />
          <stop offset="1" stopColor="#1fc8e6" />
        </linearGradient>
        <radialGradient id={`${id}gl`} cx="0.3" cy="0.2" r="0.9">
          <stop offset="0" stopColor="#fff" stopOpacity="0.35" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="24" y="24" width="464" height="464" rx="116" fill={`url(#${id}bg)`} />
      <rect x="24" y="24" width="464" height="464" rx="116" fill={`url(#${id}gl)`} />
      <circle cx="256" cy="262" r="148" fill="none" stroke="#fff" strokeOpacity="0.26" strokeWidth="16" />
      <g transform="rotate(38 256 262)">
        <path d="M256 128 L346 372 L256 320 L166 372 Z" fill="#fff" stroke="#fff" strokeWidth="26" strokeLinejoin="round" />
        <path d="M256 128 L256 320 L166 372 Z" fill="#c9d4ff" opacity="0.55" />
      </g>
      <circle cx="361" cy="367" r="21" fill="#fff" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="text-[15px] font-semibold tracking-tight">
      Mob<span className="bg-gradient-to-r from-[#8f7bff] to-[#1fc8e6] bg-clip-text text-transparent">Pilot</span>
    </span>
  );
}
