import "server-only";
import { lookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
// undici's own fetch: Node 22's built-in fetch rejects an Agent from a newer undici.
import { Agent, fetch } from "undici";
import { decodeEntities, stripHtml } from "./entities";
import { findPay, payLine } from "./pay";
import { BRAND } from "@/lib/brand";
import { boardFromHtml, boardGuesses, parseGreenhouse } from "@/lib/application/scan";

/**
 * Fetch a public web page safely. Users paste arbitrary links, so this must
 * never reach the VPS's own network: private, loopback, link-local and
 * metadata addresses are refused at connect time (which also defeats DNS
 * rebinding), only ports 80/443 are allowed, and redirects are re-checked.
 */

function publicV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  if (a === 10 || a === 127 || a === 0) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a >= 224) return false; // multicast + reserved
  // Only 192.0.0.0/24 (IETF) and 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 (documentation) are special. The rest of
  // 192.0.0.0/16 is public: WordPress.com (192.0.78.x) and WordPress VIP (192.0.66.x) host careers pages there (#1970).
  const c = Number(ip.split(".")[2]);
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return true;
}

/** An IPv6 address as its eight 16-bit groups, with a trailing dotted IPv4 part folded in. */
function groups(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/%.*$/, "");
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    if (isIP(v4[1]) !== 4) return null;
    const [a, b, c, d] = v4[1].split(".").map(Number);
    s = s.slice(0, -v4[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail, extra] = s.split("::");
  if (extra !== undefined) return null;
  const h = head ? head.split(":") : [];
  const t = tail === undefined ? [] : tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  if (fill < 0) return null;
  const all = [...h, ...Array(fill).fill("0"), ...t].map((x) => parseInt(x, 16));
  return all.length === 8 && all.every((n) => n >= 0 && n <= 0xffff) ? all : null;
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

export function isPublicIp(ip: string): boolean {
  if (isIP(ip) === 4) return publicV4(ip);
  if (isIP(ip) !== 6) return false;
  const g = groups(ip);
  if (!g) return false;
  // IPv4 inside IPv6 is checked as the IPv4 address it reaches (#207). The URL parser writes
  // [::ffff:127.0.0.1] as [::ffff:7f00:1], so the hex form has to count too.
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return g[5] === 0 && g[6] === 0 && g[7] <= 1 ? false : publicV4(v4From(g[6], g[7])); // mapped, compatible, ::, ::1
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] === 0 && g.slice(3, 6).every((x) => x === 0) && publicV4(v4From(g[6], g[7])); // NAT64; 64:ff9b:1::/48 is local
  if (g[0] === 0x2002) return publicV4(v4From(g[1], g[2])); // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return false; // Teredo, documentation
  if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // link-local
  if (g[0] >> 8 === 0xff) return false; // multicast
  return true;
}

/** DNS lookup for the connect step: fails if any address the host resolves to isn't public. Exported for tests (#403). */
export const safeLookup: LookupFunction = (hostname, options, cb) => {
  lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, "", 4);
    const list = (Array.isArray(addrs) ? addrs : [addrs]) as { address: string; family: number }[];
    const bad = list.find((a) => !isPublicIp(a.address));
    if (bad || !list.length) return cb(new Error(`Blocked address for ${hostname}`), "", 4);
    // undici calls lookup with all:true and expects the array back
    if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list);
    cb(null, list[0].address, list[0].family);
  });
};

const agent = new Agent({ connect: { timeout: 8_000, lookup: safeLookup } });

const MAX_BYTES = 2_000_000;

export class FetchError extends Error {
  /** The HTTP status, when the page answered with one. */
  status?: number;
  /** How long the site asked us to wait (Retry-After), in milliseconds, when it said (#1724). */
  retryAfterMs?: number;
  constructor(message: string, opts: { status?: number; retryAfterMs?: number } = {}) {
    super(message);
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

/** Retry-After as milliseconds: seconds ("5") or an HTTP date. Undefined when missing or unreadable (#1724). */
export function retryAfterMs(header: string | null, now = Date.now()): number | undefined {
  const v = header?.trim();
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - now) : undefined;
}

/**
 * Workday posting pages are JavaScript shells with no posting text (#724). The same posting is public JSON at
 * /wday/cxs/{tenant}/{site}/job/{rest}. Returns that address, or null when the link isn't a Workday posting.
 */
export function workdayApi(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  const tenant = u.hostname.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i)?.[1];
  if (!tenant || u.protocol !== "https:") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (/^[a-z]{2}-[a-z]{2}$/i.test(parts[0] ?? "")) parts.shift(); // optional locale, e.g. en-US
  const [site, job, ...rest] = parts;
  // A share link reads /<site>/details/<Title>_<ID>; the JSON takes the same rest under /job/ (#1071).
  if (!site || (job !== "job" && job !== "details") || !rest.length) return null;
  // The apply steps (.../R123/apply, .../R123/apply/applyManually) are not part of the job's address; jobKey drops them
  // too. A title that starts with "Apply" ("Apply-Engineer_R5") is the job (#1206).
  const step = rest.findIndex((p, i) => i > 0 && p.toLowerCase() === "apply");
  if (step > 0) rest.length = step;
  return `https://${u.hostname}/wday/cxs/${tenant}/${site}/job/${rest.join("/")}`;
}

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** The Workday posting JSON as a small HTML page, so every reader of fetchPage gets the posting text. Null if it isn't one. */
export function workdayToHtml(json: string): string | null {
  try {
    const d = JSON.parse(json) as { jobPostingInfo?: Record<string, unknown> };
    const j = d.jobPostingInfo;
    if (!j || typeof j.title !== "string" || typeof j.jobDescription !== "string") return null;
    // hiringOrganization is the legal employer ("LE0001 Relativity ODA LLC"), not the name people know, so it stays out.
    const facts = [
      ["Location", [j.location, ...(Array.isArray(j.additionalLocations) ? j.additionalLocations : [])].filter(Boolean).join("; ")],
      ["Time type", j.timeType],
      ["Posted", j.postedOn],
      ["Start date", j.startDate],
      ["Job ID", j.jobReqId],
      // Workday keeps a filled posting's data; canApply false is the sign it closed.
      j.canApply === false || j.posted === false ? ["Status", "This job is no longer accepting applications."] : null,
    ].filter((f): f is [string, string] => !!f && !!f[1]);
    return `<title>${esc(j.title)}</title>\n${facts.map(([k, v]) => `<p>${k}: ${esc(v)}</p>`).join("\n")}\n${j.jobDescription}`;
  } catch {
    return null;
  }
}

/**
 * Workable posting pages are script shells too: the HTML has the title and nothing else (#2209). The posting is public
 * JSON at apply.workable.com/api/v2/accounts/{account}/jobs/{shortcode}. Returns that address for
 * apply.workable.com/{account}/j/{shortcode} and the old {account}.workable.com/j/{shortcode}, else null.
 */
export function workableApi(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  const host = u.hostname.toLowerCase();
  let account: string | undefined;
  let code: string | undefined;
  if (host === "apply.workable.com" && parts[1] === "j") [account, , code] = parts;
  else if (/^[a-z0-9-]+\.workable\.com$/.test(host) && !/^(apply|jobs|www)\./.test(host) && parts[0] === "j") [account, code] = [host.split(".")[0], parts[1]];
  if (!account || account === "api" || !code || !/^[0-9a-z]{6,}$/i.test(code)) return null;
  return `https://apply.workable.com/api/v2/accounts/${encodeURIComponent(account)}/jobs/${code.toUpperCase()}`;
}

/** The Workable posting JSON as a small HTML page, like workdayToHtml (#2209). Null if it isn't one. */
export function workableToHtml(json: string): string | null {
  try {
    const j = JSON.parse(json) as Record<string, unknown>;
    if (!j || typeof j.title !== "string" || typeof j.description !== "string") return null;
    const place = (l: unknown) => {
      const p = l as { city?: string; region?: string; country?: string } | null;
      return p ? [p.city, p.region, p.country].filter(Boolean).join(", ") : "";
    };
    const locations = [...new Set([j.location, ...(Array.isArray(j.locations) ? j.locations : [])].map(place).filter(Boolean))];
    const types: Record<string, string> = { full: "Full time", part: "Part time", contract: "Contract", temporary: "Temporary", internship: "Internship" };
    const facts = [
      ["Location", locations.join("; ")],
      ["Workplace", typeof j.workplace === "string" ? j.workplace.replace(/_/g, " ") : j.remote === true ? "remote" : ""],
      ["Type", typeof j.type === "string" ? (types[j.type] ?? j.type) : ""],
      ["Department", Array.isArray(j.department) ? j.department.join(", ") : j.department],
      ["Posted", typeof j.published === "string" ? j.published.slice(0, 10) : ""],
      // Only a published posting takes applications.
      typeof j.state === "string" && j.state !== "published" ? ["Status", "This job is no longer accepting applications."] : null,
    ].filter((f): f is [string, string] => !!f && typeof f[1] === "string" && !!f[1]);
    const sections = [
      j.description,
      typeof j.requirements === "string" && j.requirements.trim() ? `<h2>Requirements</h2>\n${j.requirements}` : "",
      typeof j.benefits === "string" && j.benefits.trim() ? `<h2>Benefits</h2>\n${j.benefits}` : "",
    ].filter(Boolean);
    return `<title>${esc(j.title)}</title>\n${facts.map(([k, v]) => `<p>${k}: ${esc(v)}</p>`).join("\n")}\n${sections.join("\n")}`;
  } catch {
    return null;
  }
}

/**
 * Gem posting pages are script shells with only the title (#2235). The posting is public JSON at
 * api.gem.com/job_board/v0/{board}/job_posts/{id}. Returns that address for jobs.gem.com/{board}/{id}, else null.
 */
export function gemApi(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname.toLowerCase() !== "jobs.gem.com") return null;
  const [board, id] = u.pathname.split("/").filter(Boolean);
  if (!board || !id || !/^[a-z0-9_-]+$/i.test(board) || !/^[A-Za-z0-9_-]{16,}$/.test(id)) return null;
  return `https://api.gem.com/job_board/v0/${encodeURIComponent(board)}/job_posts/${id}`;
}

/** The Gem posting JSON as a small HTML page, like workableToHtml (#2235). Null if it isn't one. */
export function gemToHtml(json: string): string | null {
  try {
    const j = JSON.parse(json) as Record<string, unknown>;
    if (!j || typeof j.title !== "string" || typeof j.content !== "string") return null;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const named = (v: unknown) => str((v as { name?: unknown } | null)?.name);
    const offices = (Array.isArray(j.offices) ? j.offices : []).map((o) => named((o as { location?: unknown } | null)?.location) || named(o));
    const words = (v: unknown) => str(v).replace(/_/g, " ");
    const facts = [
      ["Location", [...new Set([named(j.location), ...offices].filter(Boolean))].join("; ")],
      ["Workplace", words(j.location_type)],
      ["Type", words(j.employment_type)],
      ["Department", (Array.isArray(j.departments) ? j.departments : []).map(named).filter(Boolean).join(", ")],
      ["Posted", str(j.first_published_at).slice(0, 10)],
    ].filter(([, v]) => v);
    return `<title>${esc(j.title)}</title>\n${facts.map(([k, v]) => `<p>${k}: ${esc(v)}</p>`).join("\n")}\n${j.content}`;
  } catch {
    return null;
  }
}

/**
 * Oracle Recruiting Cloud posting pages are script shells as well: the HTML holds only "<Company> Candidate Experience
 * page" (#2219). The posting is public JSON from the site's REST API. Returns that address for
 * <host>.oraclecloud.com/hcmUI/CandidateExperience/[<locale>/]sites/<site>/job/<id> and .../requisitions/preview/<id>,
 * apply steps included, else null.
 */
export function oracleApi(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !/(^|\.)oraclecloud\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(
    /^\/hcmui\/candidateexperience\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?sites\/([a-z0-9_-]+)\/(?:job|requisitions\/(?:preview|job))\/(\d+)(?:\/|$)/i,
  );
  if (!m) return null;
  const [, site, id] = m;
  return `https://${u.hostname}/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%22${id}%22,siteNumber=${site}`;
}

/** The Oracle posting JSON as a small HTML page, like workdayToHtml (#2219). Null if it holds no posting. */
export function oracleToHtml(json: string): string | null {
  try {
    const j = (JSON.parse(json) as { items?: Record<string, unknown>[] })?.items?.[0];
    if (!j || typeof j.Title !== "string" || typeof j.ExternalDescriptionStr !== "string") return null;
    const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const others = (Array.isArray(j.otherWorkLocations) ? j.otherWorkLocations : [])
      .map((l) => str((l as { LocationName?: unknown })?.LocationName))
      .filter(Boolean);
    const secondary = (Array.isArray(j.secondaryLocations) ? j.secondaryLocations : []).map((l) => str((l as { Name?: unknown })?.Name)).filter(Boolean);
    const facts = [
      ["Location", [...new Set([str(j.PrimaryLocation), ...secondary, ...others].filter(Boolean))].join("; ")],
      ["Workplace", str(j.WorkplaceType)],
      ["Schedule", str(j.JobSchedule)],
      ["Category", str(j.Category)],
      ["Posted", str(j.ExternalPostedStartDate).slice(0, 10)],
      ["Job ID", str(j.Id)],
    ];
    // Employers put pay and other facts in flex fields: { Prompt: "Base Pay/Salary", Value: "Silverthorne,CO $56,520.00-$56,520.00" }.
    for (const f of Array.isArray(j.requisitionFlexFields) ? j.requisitionFlexFields : []) {
      const { Prompt, Value } = (f ?? {}) as { Prompt?: unknown; Value?: unknown };
      if (str(Prompt) && str(Value)) facts.push([str(Prompt), str(Value)]);
    }
    const sections = [
      j.ExternalDescriptionStr,
      str(j.ExternalResponsibilitiesStr) && `<h2>Responsibilities</h2>\n${j.ExternalResponsibilitiesStr}`,
      str(j.ExternalQualificationsStr) && `<h2>Qualifications</h2>\n${j.ExternalQualificationsStr}`,
      str(j.OrganizationDescriptionStr) && `<h2>About the team</h2>\n${j.OrganizationDescriptionStr}`,
      str(j.CorporateDescriptionStr) && `<h2>About the company</h2>\n${j.CorporateDescriptionStr}`,
    ].filter(Boolean);
    return `<title>${esc(j.Title)}</title>\n${facts
      .filter(([, v]) => v)
      .map(([k, v]) => `<p>${esc(k)}: ${esc(v)}</p>`)
      .join("\n")}\n${sections.join("\n")}`;
  } catch {
    return null;
  }
}

/**
 * A company careers link with ?gh_jid= (#2237): the job id, or null for any other link. Greenhouse's own hosts carry
 * the board in the path and are read as they are.
 */
export function ghJidOf(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" || /(^|\.)greenhouse\.io$/i.test(u.hostname)) return null;
    const id = u.searchParams.get("gh_jid");
    return id && /^\d+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The boards to ask for a gh_jid link: the one the page embeds, else the names its host suggests, as ghEmbedOrJob does. */
export function ghJidBoards(rawUrl: string, html: string): string[] {
  const found = boardFromHtml(html);
  return found ? [found] : boardGuesses(new URL(rawUrl).hostname);
}

/** The Greenhouse job JSON as a small page: title, location, pay and the description. Null if it isn't one. */
export function greenhouseToHtml(json: string): string | null {
  try {
    const job = JSON.parse(json) as { title?: unknown; first_published?: unknown };
    const { postingHtml } = parseGreenhouse(job);
    // The day it went up is in the JSON, not the description: without it every Greenhouse find said "No date posted" (walkthrough 12-17).
    const day = typeof job.first_published === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(job.first_published)?.[0] : undefined;
    const posted = day ? `<p>Date posted: ${day}</p>\n` : "";
    return postingHtml && typeof job.title === "string" ? `<title>${esc(job.title)}</title>\n${posted}${postingHtml}` : null;
  } catch {
    return null;
  }
}

/** True when the board's job list links to jobs on this host: a board guessed from the host really is this company's (#2242). */
export function boardListsHost(listJson: string, host: string): boolean {
  const want = host.toLowerCase().replace(/^www\./, "");
  // Read as text, not JSON: a big board's list may be cut at MAX_BYTES.
  for (const m of listJson.matchAll(/"absolute_url"\s*:\s*"(https?:[^"]+)"/g)) {
    try {
      if (new URL(m[1].replace(/\\\//g, "/")).hostname.toLowerCase().replace(/^www\./, "") === want) return true;
    } catch {}
  }
  return false;
}

/** The page carries a job of its own (JobPosting data), so a board's miss doesn't outrank it. */
const OWN_JOB = /"@type"\s*:\s*\[?\s*"JobPosting"/;

const gone = (status: number) => new FetchError(`The page answered ${status}`, { status });

/**
 * The job from the page's Greenhouse board, or null. With the page read (html given) and no job on it, a 404 or 410 for
 * the job throws as gone when the board is surely the company's: the one the page embeds, or a guess whose job list
 * links back to this host. Stripe answers 200 with its open-roles list for any gh_jid (#2242). Any other guess that
 * misses proves nothing: a board by that name may be another company's (#1046).
 */
async function ghJidPosting(rawUrl: string, id: string, html: string | null): Promise<string | null> {
  const embedded = html ? boardFromHtml(html) : null;
  const canClose = html !== null && !OWN_JOB.test(html);
  for (const board of ghJidBoards(rawUrl, html ?? "")) {
    const base = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}`;
    const api = `${base}/jobs/${id}`;
    try {
      const posting = greenhouseToHtml((await fetchRaw(`${api}?questions=true&pay_transparency=true`)).html);
      // The link keeps the board findable: auto-apply reads this page again to find it (boardFromHtml in ghEmbedOrJob).
      if (posting) return `<link rel="alternate" href="${api}">\n${posting}`;
    } catch (e) {
      const status = e instanceof FetchError && (e.status === 404 || e.status === 410) ? e.status : null;
      if (!canClose || !status) continue;
      if (embedded || (await boardIsHosts(base, rawUrl))) throw gone(status);
    }
  }
  return null;
}

async function boardIsHosts(base: string, rawUrl: string): Promise<boolean> {
  try {
    return boardListsHost((await fetchRaw(`${base}/jobs`)).html, new URL(rawUrl).hostname);
  } catch {
    return false; // no list, no proof
  }
}

/** url: where the page landed. redirects: every address a redirect sent it to, in order, the last being url; only when there were any (#1925). */
export type Fetched = { url: string; html: string; redirects?: string[] };

export async function fetchPage(rawUrl: string): Promise<Fetched> {
  const api = workdayApi(rawUrl);
  if (api) {
    try {
      const html = workdayToHtml((await fetchRaw(api)).html);
      if (html) return { url: rawUrl, html };
    } catch (e) {
      // A posting Workday has removed answers 404 here, while the page itself still answers 200 with an empty shell.
      if (e instanceof FetchError && /answered (404|410)/.test(e.message)) throw e;
    }
  }
  // Workable: any failure falls back to the page, whose ?not_found=true redirect is how a closed job shows (#1099).
  const workable = workableApi(rawUrl);
  if (workable) {
    try {
      const html = workableToHtml((await fetchRaw(workable)).html);
      if (html) return { url: rawUrl, html };
    } catch {}
  }
  // Oracle: a removed posting answers 200 with no items, so any miss falls back to the page as Workable does (#2219).
  const oracle = oracleApi(rawUrl);
  if (oracle) {
    try {
      const html = oracleToHtml((await fetchRaw(oracle)).html);
      if (html) return { url: rawUrl, html };
    } catch {}
  }
  // Gem: a removed posting answers 404; the page shows that too, so any miss falls back to it (#2235).
  const gem = gemApi(rawUrl);
  if (gem) {
    try {
      const html = gemToHtml((await fetchRaw(gem)).html);
      if (html) return { url: rawUrl, html };
    } catch {}
  }
  // A company page with ?gh_jid= may build the job in the browser (Stripe shows its open-roles list): read the job from
  // its Greenhouse board. No board answers: the page as it is, so link checks still see what it shows (#2237), unless
  // the company's own board says the job is gone (#2242).
  const ghJid = ghJidOf(rawUrl);
  if (ghJid) {
    let page: Fetched;
    try {
      page = await fetchRaw(rawUrl);
    } catch (e) {
      // Gone is gone. A bot wall or a timeout: the board names from the host may still answer.
      if (e instanceof FetchError && /answered (404|410)/.test(e.message)) throw e;
      const posting = await ghJidPosting(rawUrl, ghJid, null);
      if (posting) return { url: rawUrl, html: posting };
      throw e;
    }
    const posting = await ghJidPosting(rawUrl, ghJid, page.html);
    return posting ? { ...page, html: posting } : page;
  }
  return fetchRaw(rawUrl);
}

async function fetchRaw(rawUrl: string): Promise<Fetched> {
  let url = new URL(rawUrl);
  // A closed Greenhouse job goes to the board with ?error=true, and that board may send it on to the company's own
  // careers page, so the last address alone doesn't say the job closed (#1925).
  const redirects: string[] = [];
  const landed = (html: string): Fetched => ({ url: url.toString(), html, ...(redirects.length ? { redirects } : {}) });
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new FetchError("Only http and https links are supported");
    if (url.port && url.port !== "80" && url.port !== "443") throw new FetchError("That port isn't allowed");
    if (url.username || url.password) throw new FetchError("Links with credentials aren't allowed");
    if (isIP(url.hostname.replace(/^\[|\]$/g, "")) && !isPublicIp(url.hostname.replace(/^\[|\]$/g, ""))) throw new FetchError("That address isn't allowed");
    const res = await fetch(url, {
      redirect: "manual",
      dispatcher: agent,
      signal: AbortSignal.timeout(15_000),
      headers: {
        "user-agent": `Mozilla/5.0 (compatible; ${BRAND.name}Bot/1.0; +https://findsboard.com)`,
        accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5",
        "accept-language": "en-US,en;q=0.9",
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new FetchError("Redirect without a location");
      url = new URL(loc, url);
      redirects.push(url.toString());
      continue;
    }
    if (!res.ok) throw new FetchError(`The page answered ${res.status}`, { status: res.status, retryAfterMs: retryAfterMs(res.headers.get("retry-after")) });
    const type = res.headers.get("content-type") ?? "";
    if (!/html|json|text\/plain|xml/i.test(type)) throw new FetchError("That link isn't a web page");
    const reader = res.body?.getReader();
    if (!reader) return landed("");
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
    return landed(decodeBody(Buffer.concat(chunks), type));
  }
  throw new FetchError("Too many redirects");
}

/**
 * Page bytes as text, in the charset the server or the page declares (#1036). A windows-1252 page read as UTF-8 lost
 * its en dashes and non-breaking spaces, and with them the pay range. Anything unknown reads as UTF-8.
 */
export function decodeBody(bytes: Uint8Array, contentType = "") {
  const head = Buffer.from(bytes.subarray(0, 2048)).toString("latin1");
  const label =
    contentType.match(/charset=["']?([\w.:-]+)/i)?.[1] ??
    head.match(/<meta[^>]+charset=["']?([\w.:-]+)/i)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(label.toLowerCase()).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** Readable text plus any schema.org JobPosting data, which most ATS pages embed. */

/** Parse a JSON-LD block and strip HTML from all string values. Falls back to the raw text when parsing fails (#1311). */
function cleanJsonLd(json: string): string {
  try {
    const clean = (obj: unknown): unknown => {
      if (typeof obj === "string") return stripHtml(obj);
      if (Array.isArray(obj)) return obj.map(clean);
      if (obj && typeof obj === "object") {
        const result: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj)) result[k] = clean(v);
        return result;
      }
      return obj;
    };
    return JSON.stringify(clean(JSON.parse(json)));
  } catch {
    return json;
  }
}

// Page chrome around a posting (#1312): dialogs ("you must be 18... Acknowledge"), buttons ("Refer a friend") and
// lone close marks. A dialog is dropped only when it is short: some boards show the whole job in a dialog.
const DIALOG = /\brole\s*=\s*["']?(?:alert)?dialog\b|\baria-modal\s*=\s*["']?true\b/i;
const CLOSE_MARK = /^\s*(?:[×✕✖✗]+|x)\s*$/i;

function closeOf(html: string, tag: string, from: number) {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) {
      if (--depth === 0) return re.lastIndex;
    } else if (!m[0].endsWith("/>")) depth++;
  }
  return -1;
}

/** Cut dialogs and buttons out of the page before it becomes text (#1312). */
export function dropChrome(html: string) {
  let out = "";
  let at = 0;
  const re = /<(\w+)\b([^>]*)>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const tag = m[1].toLowerCase();
    const isButton = tag === "button";
    if (m[0].endsWith("/>") || !(isButton || tag === "dialog" || DIALOG.test(m[2]))) continue;
    const end = closeOf(html, m[1], re.lastIndex);
    if (end < 0) continue;
    if (!isButton && html.slice(re.lastIndex, end).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").length > 600) continue;
    out += `${html.slice(at, m.index)} `;
    at = re.lastIndex = end;
  }
  return out + html.slice(at);
}

function htmlText(html: string) {
  return decodeEntities(
    dropChrome(html)
      .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
      // A comment is never shown, and the tag strip below would keep its words: "<!-- <p>Position filled</p> -->" (#1733).
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .split("\n")
    .filter((line) => !CLOSE_MARK.test(line))
    .join("\n")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

// A board's own box for the job text. LinkedIn's guest page puts its sign-up wall, "Report this job" and the rest of
// its chrome around it (#1662, a repeat of #1312). Only a box with real text in it counts.
const JOB_BODY = /<(div)\b[^>]*\bclass\s*=\s*["'][^"']*\bshow-more-less-html__markup\b[^"']*["'][^>]*>/i;

/** The job text's own box, when the page has one, or null. */
export function jobBody(html: string): string | null {
  const m = JOB_BODY.exec(html);
  if (!m) return null;
  const from = m.index + m[0].length;
  const end = closeOf(html, m[1], from);
  if (end < 0) return null;
  const inner = html.slice(from, end);
  return inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length >= 200 ? inner : null;
}

/**
 * The page text above the job's own box, or null when the page has no such box. LinkedIn shows a closed job's "No longer
 * accepting applications" in the top card there, which pageToText leaves out (#2460). The part nearest the box only.
 */
export function textAboveJobBody(html: string, maxChars = 3000): string | null {
  if (!jobBody(html)) return null;
  const m = JOB_BODY.exec(html);
  return m ? htmlText(html.slice(0, m.index)).slice(-maxChars) : null;
}

/**
 * The job text Greenhouse keeps in the page's embedded Remix data (#2206). Some boards render only the application form
 * on job-boards.greenhouse.io; the description then lives in loaderData > jobPost (introduction, content, conclusion)
 * and nowhere in the markup. Returns that HTML when the page has no job__description box of its own, else null.
 */
export function greenhouseJobPost(html: string): string | null {
  if (/\bclass\s*=\s*["'][^"']*\bjob__description\b/i.test(html)) return null;
  const json = html.match(/window\.__remixContext\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/)?.[1];
  if (!json) return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const loaders = (data as { state?: { loaderData?: Record<string, unknown> } })?.state?.loaderData ?? {};
  for (const v of Object.values(loaders)) {
    const post = (v as { jobPost?: Record<string, unknown> } | null)?.jobPost;
    if (!post || typeof post.content !== "string") continue;
    // The boards API escapes the HTML ("&lt;p&gt;"); the page usually doesn't. Either way it becomes markup here.
    const parts = [post.introduction, post.content, post.conclusion]
      .filter((p): p is string => typeof p === "string" && !!p.trim())
      .map((p) => (/^\s*&lt;/.test(p) ? decodeEntities(p) : p));
    const out = parts.join("\n");
    if (out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length >= 200) return out;
  }
  return null;
}

/**
 * The day a job-boards.greenhouse.io posting went up, from its embedded Remix data ("published_at"), or null. The page
 * shows no date and has no JSON-LD, so every Greenhouse find said "No date posted" (walkthrough 12-17 and 12-18).
 */
export function greenhousePosted(html: string): string | null {
  if (!/window\.__remixContext/.test(html)) return null;
  return /"published_at"\s*:\s*"(\d{4}-\d{2}-\d{2})T/.exec(html)?.[1] ?? null;
}

/** JSON-LD with its JobPosting description taken out, or as it was when it does not parse. */
function withoutDescription(json: string): string {
  try {
    const data = JSON.parse(json);
    for (const n of [data, ...(data?.["@graph"] ?? [])].flat()) if (n && /JobPosting/i.test(String(n["@type"]))) delete n.description;
    return JSON.stringify(data);
  } catch {
    return json;
  }
}

/**
 * The job text a script-rendered page keeps only in its JobPosting JSON-LD (#2233). Ashby's posting page shows just the
 * title until its app runs; the description is in the JSON-LD and nowhere in the markup. Returns that HTML when the
 * visible page has almost no text of its own, else null. STRUCTURED DATA keeps it too, but on one line, which the
 * boilerplate filter drops whole when one EEO or fraud sentence is in it; as paragraphs only those notices go.
 */
export function jsonLdJobText(html: string, visible: string): string | null {
  if (visible.length >= 300) return null;
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const nodes = [data, ...((data as { "@graph"?: unknown[] } | null)?.["@graph"] ?? [])].flat();
    for (const n of nodes) {
      const post = n as { "@type"?: unknown; description?: unknown } | null;
      if (!post || !/JobPosting/i.test(String(post["@type"])) || typeof post.description !== "string") continue;
      const desc = /^\s*&lt;/.test(post.description) ? decodeEntities(post.description) : post.description;
      if (desc.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().length >= 200) return desc;
    }
  }
  return null;
}

/**
 * Breezy's English words for the placeholders its posting pages ship (translate.breezy.js swaps them in the browser):
 * work type, level and pay period (#2221). A Breezy placeholder not listed here is a button or footer label and goes.
 */
const BREEZY_LABELS: Record<string, string> = {
  LABEL_POSITION_TYPE_PART_TIME: "Part-Time",
  LABEL_POSITION_TYPE_FULL_TIME: "Full-Time",
  LABEL_POSITION_TYPE_CONTRACT: "Contract",
  LABEL_POSITION_TYPE_TEMPORARY: "Temporary",
  LABEL_POSITION_TYPE_OTHER: "Other",
  LABEL_POSITION_TYPE_REMOTE_HYBRID: "Hybrid (Remote and In Person)",
  LABEL_POSITION_TYPE_REMOTE_WITHIN: "Remote (within locations)",
  LABEL_POSITION_TYPE_REMOTE_WITHIN_ONE: "Remote (within location)",
  LABEL_POSITION_TYPE_REMOTE_ANY: "Remote (any location)",
  LABEL_POSITION_TYPE_REMOTE: "Remote OK",
  LABEL_POSITION_TYPE_WORLDWIDE: "Remote Worldwide",
  LABEL_SALARY_PER_YEAR: "year",
  LABEL_SALARY_PER_MONTH: "month",
  LABEL_SALARY_PER_BIWEEKLY: "biweekly",
  LABEL_SALARY_PER_WEEK: "week",
  LABEL_SALARY_PER_DAY: "day",
  LABEL_SALARY_PER_HOUR: "hour",
  LABEL_EXPERIENCE_INTERNSHIP: "Internship",
  LABEL_EXPERIENCE_ENTRY_LEVEL: "Entry Level",
  LABEL_EXPERIENCE_ASSOCIATE: "Associate",
  LABEL_EXPERIENCE_MID_LEVEL: "Mid Level",
  LABEL_EXPERIENCE_SENIOR_LEVEL: "Senior",
  LABEL_EXPERIENCE_EXECUTIVE: "Executive",
  LABEL_MULTIPLE_LOCATIONS: "Multiple Locations",
};

/** A Breezy page with its %LABEL_...% placeholders in words, so the pay and text readers see "/ hour" and "Remote OK" (#2221). */
export function breezyLabels(html: string): string {
  if (!/\/\/assets-cdn\.breezy\.hr\//i.test(html)) return html;
  return html.replace(/%([A-Za-z]+(?:_[A-Za-z]+)+)%/g, (_m, key: string) => BREEZY_LABELS[key.toUpperCase()] ?? "");
}

export function pageToText(html: string, maxChars = 9000) {
  html = breezyLabels(html);
  const title = decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const whole = htmlText(html);
  const main = jobBody(html);
  // A form-only Greenhouse page: the job text from its embedded data goes first, the form after it (#2206).
  const gh = main ? null : greenhouseJobPost(html);
  // A script-shell page (Ashby): the job text from its JSON-LD, as paragraphs (#2233).
  const fromLd = main || gh ? null : jsonLdJobText(html, whole);
  const embedded = gh ?? fromLd;
  const ld: string[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    // Clean, then cut: cut first, a long description is no longer valid JSON and keeps its HTML (#1387).
    // When TEXT is the JSON-LD description, a second copy here would take half the length cap (#2233).
    if (/JobPosting/i.test(m[1])) ld.push(cleanJsonLd(fromLd ? withoutDescription(m[1].trim()) : m[1].trim()).slice(0, 6000));
  }
  const text = main ? htmlText(main) : embedded ? `${htmlText(embedded)}\n${whole}` : whole;
  // Pay goes right under the title: ATS pages often list it last, where the length cap would cut it off.
  // Read from the whole page: a board's own pay box sits outside the job text.
  const pay = findPay(html, whole);
  const posted = greenhousePosted(html);
  return [title && `TITLE: ${title}`, posted && `Date posted: ${posted}`, pay && payLine(pay), ld.length && `STRUCTURED DATA:\n${ld.join("\n")}`, `TEXT:\n${text}`]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, maxChars);
}
