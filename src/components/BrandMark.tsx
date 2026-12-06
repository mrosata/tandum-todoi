/** Tandem's mark (two overlapping rings with a check). Same artwork as public/favicon.svg. */
export function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx="14" fill="#2f6f5e" />
      <circle cx="26" cy="32" r="15" fill="none" stroke="#fff" strokeWidth="3" />
      <circle cx="38" cy="32" r="15" fill="none" stroke="#fff" strokeOpacity=".65" strokeWidth="3" />
      <path d="M24.5 33l5.5 5.5 11-11.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
