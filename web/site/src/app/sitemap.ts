import type { MetadataRoute } from "next";
import { SITE_URL } from "./site";

// Generated once at build time (required for the static export).
export const dynamic = "force-static";

// Served at <site>/sitemap.xml. GitHub Pages project sites can't have their
// own robots.txt (crawlers only read it at the domain root), so submit this
// sitemap in Google Search Console instead.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/`, changeFrequency: "monthly", priority: 1 }];
}
