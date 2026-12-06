import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from "./site";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The share image and icons come from the opengraph-image.png, icon.png and
// favicon.ico files next to this one.
export const metadata: Metadata = {
  // Origin only: Next.js already prefixes the base path (/SlugcatInMyWebsite)
  // to the file-based images, so the page URLs below are spelled out in full.
  metadataBase: new URL(new URL(SITE_URL).origin),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  keywords: ["Rain World", "Slugcat", "Slugcats", "Rain World fan game", "browser pet",
    "Survivor", "Monk", "Hunter", "Gourmand", "Artificer", "Spearmaster", "Rivulet", "Saint", "Inv", "Watcher"],
  alternates: { canonical: `${SITE_URL}/` },
  openGraph: {
    type: "website",
    url: `${SITE_URL}/`,
    siteName: SITE_NAME,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
