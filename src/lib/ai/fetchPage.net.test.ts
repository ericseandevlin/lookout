import { beforeEach, describe, expect, it, vi } from "vitest";

// fetchPage's network half (#403): the connect-time DNS guard and each hop of a fetch, with DNS and undici's fetch stubbed.
const dns = vi.hoisted(() => ({ lookup: vi.fn() }));
vi.mock("node:dns", () => ({ lookup: dns.lookup, default: { lookup: dns.lookup } }));
const http = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("undici", async (orig) => ({ ...(await orig<typeof import("undici")>()), fetch: http.fetch }));

const { fetchPage, safeLookup, FetchError } = await import("./fetchPage");

type Addr = { address: string; family: number };
function resolveTo(addrs: Addr[] | Error) {
  dns.lookup.mockImplementation((_h: string, _o: unknown, cb: (e: Error | null, a?: Addr[]) => void) =>
    addrs instanceof Error ? cb(addrs) : cb(null, addrs),
  );
}
function look(all: boolean) {
  return new Promise<{ err: Error | null; addr: unknown; family?: number }>((done) =>
    safeLookup("jobs.example.com", { all }, (err, addr, family) => done({ err, addr, family })),
  );
}

describe("safeLookup", () => {
  beforeEach(() => {
    dns.lookup.mockReset();
  });

  it("asks DNS for every address", async () => {
    resolveTo([{ address: "8.8.8.8", family: 4 }]);
    await look(false);
    expect(dns.lookup).toHaveBeenCalledWith("jobs.example.com", { all: true }, expect.any(Function));
  });

  it("returns the whole list when undici asks for all", async () => {
    const list = [{ address: "8.8.8.8", family: 4 }, { address: "2606:4700::1", family: 6 }];
    resolveTo(list);
    expect(await look(true)).toEqual({ err: null, addr: list, family: undefined });
  });

  it("returns the first address otherwise", async () => {
    resolveTo([{ address: "2606:4700::1", family: 6 }, { address: "8.8.8.8", family: 4 }]);
    expect(await look(false)).toEqual({ err: null, addr: "2606:4700::1", family: 6 });
  });

  // DNS rebinding: one private answer among public ones is enough to refuse.
  it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "::ffff:7f00:1"])("refuses a host that resolves to %s", async (bad) => {
    resolveTo([{ address: "8.8.8.8", family: 4 }, { address: bad, family: bad.includes(":") ? 6 : 4 }]);
    const r = await look(true);
    expect(r.err?.message).toBe("Blocked address for jobs.example.com");
  });

  it("refuses an empty answer", async () => {
    resolveTo([]);
    expect((await look(true)).err?.message).toBe("Blocked address for jobs.example.com");
  });

  it("passes DNS errors through", async () => {
    const e = new Error("ENOTFOUND");
    resolveTo(e);
    expect((await look(true)).err).toBe(e);
  });
});

const page = (body: BodyInit | null, init: ResponseInit & { type?: string } = {}) =>
  new Response(body, { status: init.status ?? 200, headers: { "content-type": init.type ?? "text/html; charset=utf-8", ...(init.headers as object) } });
const redirect = (location?: string, status = 302) => new Response(null, { status, headers: location ? { location } : {} });

describe("fetchPage", () => {
  beforeEach(() => {
    http.fetch.mockReset();
  });

  it("fetches with manual redirects, a timeout and the bot user agent", async () => {
    http.fetch.mockResolvedValueOnce(page("<p>hi</p>"));
    expect(await fetchPage("https://jobs.example.com/a")).toEqual({ url: "https://jobs.example.com/a", html: "<p>hi</p>" });
    const [url, opts] = http.fetch.mock.calls[0];
    expect(String(url)).toBe("https://jobs.example.com/a");
    expect(opts.redirect).toBe("manual");
    expect(opts.dispatcher).toBeDefined();
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    expect(opts.headers["user-agent"]).toMatch(/LookoutBot/);
  });

  it("follows relative and absolute redirects and reports the final URL and each hop (#1925)", async () => {
    http.fetch
      .mockResolvedValueOnce(redirect("/b?error=true", 301))
      .mockResolvedValueOnce(redirect("https://boards.example.org/c", 307))
      .mockResolvedValueOnce(page("done"));
    expect(await fetchPage("https://jobs.example.com/a")).toEqual({ url: "https://boards.example.org/c", html: "done", redirects: ["https://jobs.example.com/b?error=true", "https://boards.example.org/c"] });
    expect(http.fetch.mock.calls.map((c) => String(c[0]))).toEqual([
      "https://jobs.example.com/a",
      "https://jobs.example.com/b?error=true",
      "https://boards.example.org/c",
    ]);
  });

  // Each hop is checked again, so a public page cannot bounce the fetch inward.
  it.each([
    ["http://127.0.0.1/admin", "That address isn't allowed"],
    ["http://[::ffff:7f00:1]/", "That address isn't allowed"],
    ["http://169.254.169.254/latest/meta-data/", "That address isn't allowed"],
    ["http://jobs.example.com:5432/", "That port isn't allowed"],
    ["file:///etc/passwd", "Only http and https links are supported"],
    ["http://u:p@jobs.example.com/", "Links with credentials aren't allowed"],
  ])("refuses a redirect to %s", async (loc, msg) => {
    http.fetch.mockResolvedValueOnce(redirect(loc));
    await expect(fetchPage("https://jobs.example.com/a")).rejects.toThrow(new FetchError(msg));
    expect(http.fetch).toHaveBeenCalledTimes(1);
  });

  it("refuses a redirect without a location", async () => {
    http.fetch.mockResolvedValueOnce(redirect());
    await expect(fetchPage("https://jobs.example.com/a")).rejects.toThrow("Redirect without a location");
  });

  it("stops after 4 hops", async () => {
    http.fetch.mockImplementation(async () => redirect("/again"));
    await expect(fetchPage("https://jobs.example.com/a")).rejects.toThrow("Too many redirects");
    expect(http.fetch).toHaveBeenCalledTimes(4);
  });

  it("reports an error status", async () => {
    http.fetch.mockResolvedValueOnce(page("gone", { status: 404 }));
    await expect(fetchPage("https://jobs.example.com/a")).rejects.toThrow("The page answered 404");
  });

  it.each(["application/pdf", "image/png", ""])("refuses content type %j", async (type) => {
    http.fetch.mockResolvedValueOnce(page("x", { type }));
    await expect(fetchPage("https://jobs.example.com/a")).rejects.toThrow("That link isn't a web page");
  });

  it.each(["application/json", "text/plain", "application/xml"])("accepts %s", async (type) => {
    http.fetch.mockResolvedValueOnce(page("ok", { type }));
    expect((await fetchPage("https://jobs.example.com/a")).html).toBe("ok");
  });

  it("returns empty html for a page with no body", async () => {
    http.fetch.mockResolvedValueOnce(page(null));
    expect(await fetchPage("https://jobs.example.com/a")).toEqual({ url: "https://jobs.example.com/a", html: "" });
  });

  it("stops reading at 2 MB and keeps what came before", async () => {
    const chunk = new Uint8Array(500_000).fill(97);
    let sent = 0;
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent++;
        c.enqueue(chunk);
      },
      cancel,
    });
    http.fetch.mockResolvedValueOnce(page(body));
    const { html } = await fetchPage("https://jobs.example.com/a");
    expect(html.length).toBe(2_000_000);
    expect(cancel).toHaveBeenCalled();
    expect(sent).toBeLessThan(10);
  });
});

describe("fetchPage on a Workday posting (#724)", () => {
  const wd = "https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/Remote/Director-of-Product_R1";
  const api = "https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/Careers/job/Remote/Director-of-Product_R1";
  const json = JSON.stringify({ jobPostingInfo: { title: "Director of Product", jobDescription: "<p>Own the roadmap.</p>" } });
  beforeEach(() => {
    http.fetch.mockReset();
  });

  it("reads the posting JSON and keeps the posting's own link", async () => {
    http.fetch.mockResolvedValueOnce(page(json, { type: "application/json" }));
    const r = await fetchPage(wd);
    expect(String(http.fetch.mock.calls[0][0])).toBe(api);
    expect(r.url).toBe(wd);
    expect(r.html).toContain("<title>Director of Product</title>");
    expect(r.html).toContain("Own the roadmap.");
  });

  it("a removed posting is a 404, not an empty shell", async () => {
    http.fetch.mockResolvedValueOnce(page("{}", { status: 404, type: "application/json" }));
    await expect(fetchPage(wd)).rejects.toThrow("The page answered 404");
    expect(http.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an error from the JSON address", () => page("no", { status: 500 })],
    ["JSON that isn't a posting", () => page("{}", { type: "application/json" })],
  ])("falls back to the page on %s", async (_n, first) => {
    http.fetch.mockResolvedValueOnce(first()).mockResolvedValueOnce(page("<p>shell</p>"));
    expect(await fetchPage(wd)).toEqual({ url: wd, html: "<p>shell</p>" });
    expect(String(http.fetch.mock.calls[1][0])).toBe(wd);
  });
});

describe("fetchPage on a Workable posting (#2209)", () => {
  const wk = "https://apply.workable.com/acme/j/2F83B48969/";
  const api = "https://apply.workable.com/api/v2/accounts/acme/jobs/2F83B48969";
  const json = JSON.stringify({ title: "Senior Engineer", state: "published", description: "<p>Build bot detection.</p>" });
  beforeEach(() => {
    http.fetch.mockReset();
  });

  it("reads the posting JSON and keeps the posting's own link", async () => {
    http.fetch.mockResolvedValueOnce(page(json, { type: "application/json" }));
    const r = await fetchPage(wk);
    expect(String(http.fetch.mock.calls[0][0])).toBe(api);
    expect(r.url).toBe(wk);
    expect(r.html).toContain("<title>Senior Engineer</title>");
    expect(r.html).toContain("Build bot detection.");
  });

  it.each([
    // A closed job: the page's ?not_found=true redirect is what the link check reads (#1099).
    ["a 404 from the JSON address", () => page("{}", { status: 404, type: "application/json" })],
    ["an error from the JSON address", () => page("no", { status: 500 })],
    ["JSON that isn't a posting", () => page("{}", { type: "application/json" })],
  ])("falls back to the page on %s", async (_n, first) => {
    http.fetch.mockResolvedValueOnce(first()).mockResolvedValueOnce(page("<p>shell</p>"));
    expect(await fetchPage(wk)).toEqual({ url: wk, html: "<p>shell</p>" });
    expect(String(http.fetch.mock.calls[1][0])).toBe(wk);
  });
});

describe("fetchPage on an Oracle Recruiting Cloud posting (#2219)", () => {
  const oc = "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/2101";
  const api =
    "https://acme.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;Id=%222101%22,siteNumber=CX_1";
  const json = JSON.stringify({ items: [{ Title: "Private Client Advisor", ExternalDescriptionStr: "<p>Advise clients.</p>" }] });
  beforeEach(() => {
    http.fetch.mockReset();
  });

  it("reads the posting JSON and keeps the posting's own link", async () => {
    http.fetch.mockResolvedValueOnce(page(json, { type: "application/vnd.oracle.adf.resourcecollection+json" }));
    const r = await fetchPage(oc);
    expect(String(http.fetch.mock.calls[0][0])).toBe(api);
    expect(r.url).toBe(oc);
    expect(r.html).toContain("<title>Private Client Advisor</title>");
    expect(r.html).toContain("Advise clients.");
  });

  it.each([
    // A removed posting answers 200 with no items; the page then lands on Oracle's errors/404 page.
    ["no items from the JSON address", () => page(JSON.stringify({ items: [], count: 0 }), { type: "application/json" })],
    ["an error from the JSON address", () => page("no", { status: 500 })],
  ])("falls back to the page on %s", async (_n, first) => {
    http.fetch.mockResolvedValueOnce(first()).mockResolvedValueOnce(page("<p>shell</p>"));
    expect(await fetchPage(oc)).toEqual({ url: oc, html: "<p>shell</p>" });
    expect(String(http.fetch.mock.calls[1][0])).toBe(oc);
  });
});

describe("fetchPage on a company ?gh_jid= link whose job closed (#2242)", () => {
  const LINK = "https://stripe.com/jobs/search?gh_jid=5000001";
  const API = "https://boards-api.greenhouse.io/v1/boards";
  const LIST = (host: string) => JSON.stringify({ jobs: [{ absolute_url: `https://${host}/jobs/search?gh_jid=8138044` }] });
  const json = (body: string, status = 200) => page(body, { status, type: "application/json" });
  // Answers by address; anything not listed answers 404.
  function serve(routes: Record<string, () => Response>) {
    http.fetch.mockReset();
    http.fetch.mockImplementation(async (u: URL | string) => {
      const s = String(u);
      const key = Object.keys(routes).find((k) => s === k || s.startsWith(`${k}?`));
      return key ? routes[key]() : json("{}", 404);
    });
  }
  const ROLES = "<title>Stripe Careers | Open Roles</title><p>AI Engineer</p>";

  it("reads as gone when the guessed board is the company's and lacks the job", async () => {
    serve({ [LINK]: () => page(ROLES), [`${API}/stripe/jobs`]: () => json(LIST("stripe.com")) });
    await expect(fetchPage(LINK)).rejects.toMatchObject({ message: "The page answered 404", status: 404 });
  });

  it("reads as gone on a 410 from the board the page embeds, with no list needed", async () => {
    const link = "https://careers.acme.com/job?gh_jid=7";
    serve({ [link]: () => page('<script src="https://boards.greenhouse.io/embed/job_board/js?for=acmeinc"></script>'), [`${API}/acmeinc/jobs/7`]: () => json("{}", 410) });
    await expect(fetchPage(link)).rejects.toMatchObject({ status: 410 });
    expect(http.fetch.mock.calls.map((c) => String(c[0]))).not.toContain(`${API}/acmeinc/jobs`);
  });

  it("keeps the page when the guessed board is another company's", async () => {
    serve({ [LINK]: () => page(ROLES), [`${API}/stripe/jobs`]: () => json(LIST("other.example")) });
    expect((await fetchPage(LINK)).html).toBe(ROLES);
  });

  it("keeps the page when the board list can't be read", async () => {
    serve({ [LINK]: () => page(ROLES), [`${API}/stripe/jobs`]: () => json("{}", 500) });
    expect((await fetchPage(LINK)).html).toBe(ROLES);
  });

  it("keeps the page when the board fails for another reason", async () => {
    serve({ [LINK]: () => page(ROLES), [`${API}/stripe/jobs/5000001`]: () => json("{}", 503), [`${API}/stripe/jobs`]: () => json(LIST("stripe.com")) });
    expect((await fetchPage(LINK)).html).toBe(ROLES);
  });

  it("keeps a page that shows a job of its own", async () => {
    const own = '<script type="application/ld+json">{"@type":"JobPosting","title":"AI Engineer"}</script>';
    serve({ [LINK]: () => page(own), [`${API}/stripe/jobs`]: () => json(LIST("stripe.com")) });
    expect((await fetchPage(LINK)).html).toBe(own);
  });

  it("still reads the job when the board has it", async () => {
    const job = JSON.stringify({ title: "AI Engineer", location: { name: "SF" }, content: "&lt;p&gt;Build it.&lt;/p&gt;", questions: [] });
    serve({ [LINK]: () => page(ROLES), [`${API}/stripe/jobs/5000001`]: () => json(job) });
    expect((await fetchPage(LINK)).html).toContain("<title>AI Engineer</title>");
  });
});
