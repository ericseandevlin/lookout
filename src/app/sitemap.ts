import type { MetadataRoute } from "next";
import { env } from "@/lib/env";
import { publicPaths } from "@/lib/seo";

export const dynamic = "force-dynamic";

/** sitemap.xml (#2193): the public marketing pages, on APP_URL. */
export default function sitemap(): MetadataRoute.Sitemap {
  return publicPaths().map((p) => ({ url: `${env.appUrl}${p === "/" ? "" : p}` }));
}
