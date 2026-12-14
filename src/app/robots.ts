import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { publicPaths } from "@/lib/seo";

export const dynamic = "force-dynamic";

/** The signed-in app (src/app/(app)) and the API. Never crawled. */
export const APP_PATHS = ["/admin", "/apply", "/events", "/finds", "/interview", "/materials", "/profile", "/settings"];

/**
 * robots.txt (#2193). Blocks the app and /api. Other noindex routes (join, signin, ...) stay crawlable on purpose:
 * Google has to fetch a page to see its noindex meta, and /_next assets must load for the public pages to render.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: publicPaths(), disallow: ["/api/", ...APP_PATHS] },
    sitemap: `${env.appUrl}/sitemap.xml`,
  };
}
