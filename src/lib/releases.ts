import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cmpVersion, type Release, type ReleaseItem } from "./releaseRules";

/**
 * Release notes (#1950): one file per release in /releases. The modal, the /updates page and the newsletter draft
 * all read these. A file that breaks a rule throws, so a bad note fails the build and the tests, not a page.
 */
const DIR = join(process.cwd(), "releases");

export function parseRelease(file: string, text: string): Release {
  const fail = (why: string): never => {
    throw new Error(`releases/${file}: ${why}`);
  };
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) return fail("no frontmatter");
  const head = Object.fromEntries(
    m[1].split("\n").filter((l) => l.includes(":")).map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim(), l.slice(i + 1).replace(/\s+#.*$/, "").trim()];
    }),
  );
  const { version, name, date, kind } = head as Record<string, string | undefined>;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) return fail("version must be x.y.z");
  if (`${version}.md` !== file) return fail(`version ${version} does not match the file name`);
  if (!name) return fail("name is missing");
  if (name.split(/\s+/).length > 4) return fail("name is over 4 words");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("date must be YYYY-MM-DD");
  if (kind !== "minor" && kind !== "major") return fail("kind must be minor or major");
  const items: ReleaseItem[] = m[2].split("\n").filter((l) => l.startsWith("- ")).map((l) => {
    const line = l.slice(2).trim();
    const link = /\s*\[Show me\]\((\/[^)\s]*)\)\s*$/.exec(line);
    return link ? { text: line.slice(0, link.index).trim(), show: link[1] } : { text: line };
  });
  if (!items.length) return fail("no lines");
  if (items.length > 3) return fail("more than 3 lines");
  if (items.filter((i) => i.show).length > 1) return fail("more than one Show me");
  return { version, name, date, kind, items };
}

let cache: Release[] | null = null;

/** Every release, newest first. */
export function allReleases(): Release[] {
  if (cache) return cache;
  const files = readdirSync(DIR).filter((f) => /^\d+\.\d+\.\d+\.md$/.test(f));
  cache = files.map((f) => parseRelease(f, readFileSync(join(DIR, f), "utf8"))).sort((a, b) => cmpVersion(b.version, a.version));
  return cache;
}

/** Releases that are out: the date is today or earlier. */
export function liveReleases(today = new Date().toISOString().slice(0, 10)): Release[] {
  return allReleases().filter((r) => r.date <= today);
}
