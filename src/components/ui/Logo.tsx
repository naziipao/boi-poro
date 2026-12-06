import { useId } from "react";

/**
 * The Boi Pori logo: an open book with a gold bookmark on a green tile.
 * Keep in step with public/logo.svg (used for the app icons).
 */
export function Logo({
  size = 36,
  className = "",
  title,
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const left = "M250 176 C 214 146, 156 138, 100 152 L100 346 C 156 334, 214 338, 250 368 Z";
  const right = "M262 176 C 298 146, 356 138, 412 152 L412 346 C 356 334, 298 338, 262 368 Z";

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <linearGradient id={`${uid}bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2fae85" />
          <stop offset="1" stopColor="#115840" />
        </linearGradient>
        <radialGradient id={`${uid}hl`} cx=".3" cy=".1" r=".8">
          <stop offset="0" stopColor="#ffffff" stopOpacity=".28" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill={`url(#${uid}bg)`} />
      <rect width="512" height="512" rx="116" fill={`url(#${uid}hl)`} />
      <ellipse cx="256" cy="392" rx="150" ry="14" fill="#06281d" fillOpacity=".28" />
      <g stroke="#0c3d2e" strokeOpacity=".55" strokeWidth="30" strokeLinejoin="round" fill="#0c3d2e" fillOpacity=".55">
        <path d={left} />
        <path d={right} />
      </g>
      <path d={left} fill="#fffaf0" />
      <path d={right} fill="#f1e9d6" />
      <path d="M250 176 L250 368" stroke="#d8cdb2" strokeWidth="3" />
      <path d="M262 176 L262 368" stroke="#d8cdb2" strokeWidth="3" />
      <g fill="#1f7a5c">
        <rect x="128" y="222" width="96" height="8" rx="4" fillOpacity=".3" />
        <rect x="128" y="256" width="96" height="8" rx="4" fillOpacity=".3" />
        <rect x="128" y="290" width="64" height="8" rx="4" fillOpacity=".3" />
        <rect x="288" y="278" width="96" height="8" rx="4" fillOpacity=".24" />
        <rect x="320" y="312" width="64" height="8" rx="4" fillOpacity=".24" />
      </g>
      <path d="M322 118 H378 V250 L350 226 L322 250 Z" fill="#f4b73f" />
      <path d="M350 118 H378 V250 L350 226 Z" fill="#dd9a1e" />
      <path d="M322 118 H378" stroke="#ffd679" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
