// The Tridi lockup (mark + "tridi"). Both variants are in the page and CSS shows the
// one that matches the theme, so it follows [data-theme] as well as the system setting.
export function Logo({ className = '' }: { className?: string }) {
  return (
    <span className={`logo ${className}`} role="img" aria-label="Tridi">
      <img className="logo-light" src="/brand/tridi-lockup.svg" alt="" width={364} height={98} />
      <img className="logo-dark" src="/brand/tridi-lockup-dark.svg" alt="" width={364} height={98} />
    </span>
  );
}
