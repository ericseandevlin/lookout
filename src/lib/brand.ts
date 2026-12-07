/**
 * The product's name, in one place (#9, #30). All copy and AI prompts under src read the name from here, so a
 * rename starts with this file. Use BRAND.name in new copy; don't type the name. Saved "closed" notes keep the old
 * name, and linkState matches both. Static files (public/, extension/, docs) still say it directly.
 */
export const BRAND = {
  name: "Lookout",
  tagline: "a search agent that reads the postings for you",
  maker: { name: "Eric Devlin", url: "https://ericdevlin.co" },
  repo: "https://github.com/ericseandevlin/lookout",
} as const;

/** "Page · Lookout", the title format every public page uses. */
export const pageTitle = (page: string) => `${page} · ${BRAND.name}`;
