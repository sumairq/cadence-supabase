/**
 * The share card.
 *
 * Deliberately carries no figures. An OG image is cached by every crawler that
 * fetches it, so "121 sessions open this week" would be wrong within a day and
 * there is no way to invalidate it — the same reason the page itself renders
 * those numbers live rather than baking them in.
 *
 * What it does carry is the ribbon, drawn at poster scale as the graphic it is:
 * bars of varying length at varying heights. That is a mark, not a claim about
 * anybody's calendar.
 *
 * No custom font is loaded. ImageResponse only accepts TTF/OTF/WOFF and
 * next/font ships WOFF2, so pulling Bricolage in here would mean adding a
 * duplicate font file to the repo for one image. The default face is close
 * enough at this size to not be worth the weight.
 */
import { ImageResponse } from "next/og";

export const alt =
  "Cadence — book an hour with someone who has already done it";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#2B2350";
const CANVAS = "#FFF7E6";
const HONEY = "#D9A441";

/** Seven columns of bars: [top offset %, width %] per mark. */
const COLUMNS: readonly (readonly [number, number][])[] = [
  [
    [14, 62],
    [30, 40],
    [58, 78],
  ],
  [
    [8, 84],
    [24, 52],
    [46, 66],
    [72, 44],
  ],
  [
    [20, 48],
    [40, 90],
    [64, 58],
  ],
  [
    [12, 70],
    [34, 46],
    [52, 82],
    [80, 38],
  ],
  [
    [26, 56],
    [48, 74],
    [68, 50],
  ],
  [
    [10, 44],
    [30, 88],
    [56, 62],
    [78, 52],
  ],
  [
    [18, 76],
    [42, 54],
    [70, 68],
  ],
];

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: INK,
          padding: 68,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              fontSize: 30,
              color: HONEY,
              letterSpacing: 6,
              textTransform: "uppercase",
            }}
          >
            Cadence
          </div>
          <div
            style={{
              marginTop: 24,
              fontSize: 64,
              lineHeight: 1.12,
              color: CANVAS,
              maxWidth: 1000,
            }}
          >
            Book an hour with someone who has already done it.
          </div>
        </div>

        <div style={{ display: "flex", gap: 18, height: 150, marginTop: 24 }}>
          {COLUMNS.map((marks, column) => (
            <div
              key={column}
              style={{
                display: "flex",
                position: "relative",
                flex: 1,
                background: "rgba(255,247,230,0.07)",
                borderRadius: 4,
              }}
            >
              {marks.map(([top, width]) => (
                <div
                  key={`${top}-${width}`}
                  style={{
                    position: "absolute",
                    top: `${top}%`,
                    left: 0,
                    width: `${width}%`,
                    height: 7,
                    borderRadius: 4,
                    background: HONEY,
                  }}
                />
              ))}
            </div>
          ))}
        </div>

        <div
          style={{ fontSize: 26, marginTop: 24, color: "rgba(255,247,230,0.72)" }}
        >
          1:1 sessions with instructors who teach for a living
        </div>
      </div>
    ),
    size,
  );
}
