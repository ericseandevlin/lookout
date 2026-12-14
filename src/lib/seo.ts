import type { Metadata } from "next";
import { featureOn } from "@/lib/features";

/** The root layout keeps every page noindex. Public marketing pages opt in with this (#2193). */
export const INDEXABLE: Metadata["robots"] = { index: true, follow: true };

/** Public pages Google may index, for robots.txt and the sitemap. /what-it-finds 404s unless FEATURE_WAITLIST=on, so it is listed only then. */
export function publicPaths(): string[] {
  return ["/", ...(featureOn("WAITLIST") ? ["/what-it-finds"] : []), "/privacy", "/terms"];
}
