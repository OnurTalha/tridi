// The Tridi lockup (mark + "tridi"). Both variants are in the page and CSS shows the
// one that matches the theme, so it follows [data-theme] as well as the system setting.
// The mark alone is there too, for a phone header that has no room for the lockup.
export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`logo ${className}`} role="img" aria-label="Tridi">
      <span className="logo-full">
        <img className="logo-light" src="/brand/tridi-lockup.svg" alt="" width={364} height={98} />
        <img className="logo-dark" src="/brand/tridi-lockup-dark.svg" alt="" width={364} height={98} />
      </span>
      <span className="logo-mark">
        <img className="logo-light" src="/brand/tridi-mark.svg" alt="" width={64} height={64} />
        <img className="logo-dark" src="/brand/tridi-mark-dark.svg" alt="" width={64} height={64} />
      </span>
    </span>
  );
}
