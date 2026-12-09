/**
 * App mark: a check in a rounded tile.
 * In the app it follows the theme (black tile in light mode, white in dark).
 * The PWA icons pass fixed colors, since image rendering has no theme.
 */
export function LogoMark({
  size = 512,
  tile = "var(--accent)",
  mark = "var(--accent-foreground)",
}: {
  size?: number;
  tile?: string;
  mark?: string;
}) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.22,
        background: tile,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none">
        <path
          d="M5 12.5l4.2 4.2L19 7"
          style={{ stroke: mark }}
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="19" cy="17.5" r="1.6" style={{ fill: mark }} opacity="0.85" />
      </svg>
    </div>
  );
}
