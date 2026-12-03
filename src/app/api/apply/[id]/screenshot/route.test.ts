import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
let current: typeof schema.users.$inferSelect | null = null;
let beta = true;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => current, refreshSession: async () => {} }));
vi.mock("@/lib/apply", async (orig) => ({ ...(await orig<typeof import("@/lib/apply")>()), canUseAutoApply: () => beta }));
// Screenshots live under a temp folder, not the app's data folder.
const dir = await mkdtemp(path.join(os.tmpdir(), "lookout-shots-"));
vi.mock("@/lib/application/submit", () => ({ shotDir: (id: string) => path.join(dir, id) }));

const { GET } = await import("./route");

const shot = (id: string, which?: string) =>
  GET(new Request(`https://lookout.test/api/apply/${id}/screenshot${which === undefined ? "" : `?which=${encodeURIComponent(which)}`}`), {
    params: Promise.resolve({ id }),
  });

const FILLED = Buffer.from("filled-png");
const AFTER = Buffer.from("after-submit-png");
let mine = "";
let theirs = "";

async function application(userId: string, n: number) {
  const [opp] = await db.insert(schema.opportunities).values({ company: `Venue ${n}`, title: "Director of Events", fingerprint: `fp-${n}` }).returning();
  return (await db.insert(schema.applications).values({ userId, opportunityId: opp.id, status: "needs_review" }).returning())[0].id;
}

async function writeShots(id: string, files: Record<string, Buffer>) {
  await mkdir(path.join(dir, id), { recursive: true });
  for (const [name, buf] of Object.entries(files)) await writeFile(path.join(dir, id, name), buf);
}

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  beta = true;
  await db.delete(schema.users);
  await db.delete(schema.opportunities);
  const [me, other] = await db.insert(schema.users).values([{ email: "maya@example.com" }, { email: "other@example.com" }]).returning();
  current = me;
  mine = await application(me.id, 1);
  theirs = await application(other.id, 2);
  await writeShots(mine, { "filled.png": FILLED, "after-submit.png": AFTER });
  await writeShots(theirs, { "filled.png": FILLED });
});

const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());

describe("GET /api/apply/[id]/screenshot (#2096)", () => {
  it("serves the filled form by default, as a PNG nobody caches", async () => {
    const res = await shot(mine);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await bytes(res)).toEqual(FILLED);
  });

  it("serves the page after Submit when asked", async () => {
    expect(await bytes(await shot(mine, "after-submit"))).toEqual(AFTER);
  });

  it("serves the filled form for any other which, including a path", async () => {
    expect(await bytes(await shot(mine, "confirmation"))).toEqual(FILLED);
    expect(await bytes(await shot(mine, "../../etc/passwd"))).toEqual(FILLED);
    expect(await bytes(await shot(mine, ""))).toEqual(FILLED);
  });

  it("says there is no screenshot yet when the file is missing", async () => {
    const fresh = await application(current!.id, 3);
    const res = await shot(fresh);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "No screenshot yet" });
    await writeShots(fresh, { "filled.png": FILLED });
    expect((await shot(fresh, "after-submit")).status).toBe(404);
  });

  it("hides someone else's application", async () => {
    const res = await shot(theirs);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: "Not found" });
  });

  it("refuses an id that isn't a uuid", async () => {
    expect((await shot("..")).status).toBe(404);
    expect((await shot("not-an-id")).status).toBe(404);
  });

  it("is not there with auto-apply off", async () => {
    beta = false;
    expect((await shot(mine)).status).toBe(404);
  });

  it("needs a signed-in person", async () => {
    current = null;
    expect((await shot(mine)).status).toBe(401);
  });
});
