import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/site.config";

export default function robots(): MetadataRoute.Robots {
  return {
    // /og is every page's share image. It must stay open: Facebook, LinkedIn and X obey this file, and
    // while it was listed here (to 7 Dec 2026) a link to the site could show with no picture.
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/thank-you"] }],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
