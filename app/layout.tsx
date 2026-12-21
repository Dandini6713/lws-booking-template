import type { Metadata, Viewport } from "next";
import { currentBusiness, single } from "@/lib/business";
import { fontCss } from "@/lib/fonts";
import "./globals.css";

async function settings() {
  return ((await currentBusiness()) ?? single).settings;
}

export async function generateMetadata(): Promise<Metadata> {
  // An address no client owns: say nothing about anyone, and keep it out of search.
  if (!(await currentBusiness())) return { title: "Not found", robots: { index: false, follow: false } };
  const { business, copy, mode } = await settings();
  return {
    title: `Book with ${business.name}`,
    description: mode === "quote" ? copy.quoteHeroLine : copy.heroLine,
    appleWebApp: { capable: true, title: business.shortName, statusBarStyle: "default" },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const { brand } = await settings();
  return { themeColor: brand.colours.paper, width: "device-width", initialScale: 1, viewportFit: "cover" };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { brand } = await settings();
  const fonts = fontCss(brand.displayFont, brand.bodyFont);
  // Colours and radius are checked as hex and px before they get here, so they're safe inside <style>.
  const vars = `${fonts.faces}:root{
  --ink:${brand.colours.ink};--paper:${brand.colours.paper};--surface:${brand.colours.surface};
  --accent:${brand.colours.accent};--accent-ink:${brand.colours.accentInk};--muted:${brand.colours.muted};
  --line:${brand.colours.line};--radius:${brand.radius};
  --font-display:${fonts.display};--font-body:${fonts.body};
}`;
  return (
    <html lang="en-GB">
      <head>
        {fonts.preload.map((href) => (
          <link key={href} rel="preload" href={href} as="font" type="font/woff2" crossOrigin="" />
        ))}
        <style dangerouslySetInnerHTML={{ __html: vars }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
