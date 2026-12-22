/**
 * Fonts served from this app (public/fonts, latin subset, all SIL Open Font Licence), so no customer's
 * browser is sent to Google. A business picks any two of these in brand.displayFont and brand.bodyFont;
 * anything else falls back to the system font. To add one, drop its woff2 in public/fonts and list it here.
 */
export const FONTS: Record<string, { file: string; weight: string }[]> = {
  "Bricolage Grotesque": [{ file: "bricolage-grotesque-400-700.woff2", weight: "400 700" }],
  "Instrument Sans": [{ file: "instrument-sans-400-700.woff2", weight: "400 700" }],
  "Fraunces": [{ file: "fraunces-400-700.woff2", weight: "400 700" }],
  "Playfair Display": [{ file: "playfair-display-400-700.woff2", weight: "400 700" }],
  "Cormorant Garamond": [{ file: "cormorant-garamond-400.woff2", weight: "400" }, { file: "cormorant-garamond-500.woff2", weight: "500" }, { file: "cormorant-garamond-600.woff2", weight: "600" }, { file: "cormorant-garamond-700.woff2", weight: "700" }],
  "DM Sans": [{ file: "dm-sans-400-700.woff2", weight: "400 700" }],
  "Manrope": [{ file: "manrope-400-700.woff2", weight: "400 700" }],
  "Outfit": [{ file: "outfit-400-700.woff2", weight: "400 700" }],
  "Lora": [{ file: "lora-400-700.woff2", weight: "400 700" }],
  "Inter": [{ file: "inter-400-700.woff2", weight: "400 700" }],
};

const SYSTEM = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** @font-face rules for the fonts a business uses, plus the family stacks for the CSS variables. */
export function fontCss(display: string, body: string) {
  const used = Array.from(new Set([display, body])).filter((f) => FONTS[f]);
  const faces = used
    .flatMap((f) => FONTS[f].map((x) => `@font-face{font-family:"${f}";src:url(/fonts/${x.file}) format("woff2");font-weight:${x.weight};font-style:normal;font-display:swap}`))
    .join("");
  const stack = (f: string) => (FONTS[f] ? `"${f}", ${SYSTEM}` : SYSTEM);
  return { faces, display: stack(display), body: stack(body), preload: used.map((f) => `/fonts/${FONTS[f][0].file}`) };
}
