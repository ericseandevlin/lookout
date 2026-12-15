import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import robots, { APP_PATHS } from "./robots";
import sitemap from "./sitemap";

vi.mock("next/font/google", () => ({ Instrument_Sans: () => ({ variable: "" }), Syne: () => ({ variable: "" }) }));
const { generateMetadata } = await import("./layout");

// Search indexing (#2193): only the public marketing pages may be indexed.
const APP = join(process.cwd(), "src/app");
const pages = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pages(join(dir, e.name)) : e.name === "page.tsx" ? [join(dir, e.name)] : []));
const route = (file: string) => "/" + relative(APP, file).replace(/(^|\/)page\.tsx$/, "").replace(/\([^)]+\)\/?/g, "").replace(/\/$/, "");
const INDEXED = ["/", "/docs/[[...slug]]", "/privacy", "/terms", "/what-it-finds"];

afterEach(() => vi.unstubAllEnvs());

describe("robots meta", () => {
  it("is noindex, nofollow by default, from the root layout", () => {
    expect(generateMetadata().robots).toEqual({ index: false, follow: false });
  });

  it("opts in a public page", async () => {
    const { metadata } = await import("./privacy/page");
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });

  it("leaves app pages on the noindex default", () => {
    const finds = pages(APP).find((f) => route(f) === "/finds")!;
    expect(finds).toBeTruthy();
    expect(readFileSync(finds, "utf8")).not.toMatch(/robots|INDEXABLE/);
  });

  it("is opted in on exactly the public pages and the help pages", () => {
    const optedIn = pages(APP).filter((f) => /INDEXABLE|index:\s*true/.test(readFileSync(f, "utf8"))).map(route).sort();
    expect(optedIn).toEqual(INDEXED);
  });
});

describe("robots.txt and sitemap", () => {
  it("block every app route and the API, and point at the sitemap", () => {
    vi.stubEnv("APP_URL", "https://lookout.example.com/");
    const appDirs = readdirSync(join(APP, "(app)"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => "/" + e.name).sort();
    expect([...APP_PATHS].sort()).toEqual(appDirs);
    const r = robots();
    expect(r.rules).toMatchObject({ userAgent: "*", disallow: ["/api/", ...APP_PATHS] });
    expect(r.sitemap).toBe("https://lookout.example.com/sitemap.xml");
  });

  it("list /what-it-finds only while it is switched on", () => {
    vi.stubEnv("APP_URL", "https://lookout.example.com");
    expect(sitemap().map((e) => e.url).slice(0, 3)).toEqual(["https://lookout.example.com", "https://lookout.example.com/privacy", "https://lookout.example.com/terms"]);
    expect(sitemap().map((e) => e.url)).not.toContain("https://lookout.example.com/what-it-finds");
    vi.stubEnv("FEATURE_WAITLIST", "on");
    expect(sitemap().map((e) => e.url)).toContain("https://lookout.example.com/what-it-finds");
  });

  it("list every help page (#1330)", () => {
    vi.stubEnv("APP_URL", "https://lookout.example.com");
    const urls = sitemap().map((e) => e.url);
    expect(urls).toContain("https://lookout.example.com/docs");
    expect(urls).toContain("https://lookout.example.com/docs/search-schedule");
    expect(urls).toContain("https://lookout.example.com/docs/auto-apply");
    expect(urls).not.toContain("https://lookout.example.com/docs/introduction");
  });
});
