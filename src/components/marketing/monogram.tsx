/**
 * An instructor's avatar.
 *
 * A real uploaded photo when there is one, and a monogram when there is not.
 *
 * The monogram is not a placeholder for a missing feature — it is the answer
 * to a real constraint. Attaching stock photographs of actual people to seeded
 * instructors would be the same kind of fabrication as inventing testimonials,
 * so the seed sets no avatar and this renders initials on the tint of whatever
 * that person teaches. The moment an instructor uploads a real photo through
 * the dashboard, `avatarUrl` fills in and the photo path below takes over with
 * no change here.
 */
import Image from "next/image";

/** Category slug -> tint token. Unknown or missing slugs get the neutral. */
const TINT_BY_CATEGORY: Readonly<Record<string, string>> = {
  music: "var(--m-tint-music)",
  languages: "var(--m-tint-languages)",
  fitness: "var(--m-tint-fitness)",
  technology: "var(--m-tint-technology)",
  business: "var(--m-tint-business)",
  academics: "var(--m-tint-academics)",
  creative: "var(--m-tint-creative)",
};

/**
 * Titles carry no identity, so they are dropped before initials are taken —
 * otherwise "Dr. Maya Chen" reads as DM.
 */
const TITLES = new Set(["dr", "dr.", "prof", "prof.", "mr", "mr.", "ms", "ms.", "mrs", "mrs."]);

export function initialsFor(name: string): string {
  const words = name
    .split(/\s+/)
    .filter((word) => word.length > 0 && !TITLES.has(word.toLowerCase()));

  const letters = words
    .map((word) => [...word][0] ?? "")
    .filter((letter) => /\p{L}/u.test(letter));

  if (letters.length === 0) return "?";
  if (letters.length === 1) return letters[0]!.toUpperCase();
  return `${letters[0]}${letters[letters.length - 1]}`.toUpperCase();
}

type MonogramProps = {
  name: string;
  categorySlug: string | null;
  avatarUrl: string | null;
  /** Rendered size in px. Fixed at the call site so nothing reflows. */
  size: number;
};

export function Avatar({ name, categorySlug, avatarUrl, size }: MonogramProps) {
  if (avatarUrl) {
    return (
      <Image
        src={avatarUrl}
        alt=""
        width={size}
        height={size}
        // Uploaded avatars are capped at 2 MB and served from the public
        // bucket's CDN; a blurred 8px preview keeps the frame filled while it
        // arrives, and the fixed width/height mean it never shifts the card.
        placeholder="blur"
        blurDataURL={BLUR_DATA_URL}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full font-display font-semibold text-m-ink select-none"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.36),
        background:
          TINT_BY_CATEGORY[categorySlug ?? ""] ?? "var(--m-tint-default)",
      }}
    >
      {initialsFor(name)}
    </span>
  );
}

/**
 * A single warm-grey pixel. The avatars bucket stores no thumbnail, so there
 * is no real low-frequency preview to encode; a flat swatch in the page's own
 * palette is honest about that and still gives next/image the placeholder it
 * needs to reserve the frame.
 */
const BLUR_DATA_URL =
  "data:image/gif;base64,R0lGODlhAQABAPAAAOfi2QAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
