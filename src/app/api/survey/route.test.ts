import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

// An in-process Postgres with the real migrations, standing in for the app database.
const pg = new PGlite();
const db = drizzle(pg, { schema });
vi.mock("@/lib/db", () => ({ db, schema }));
vi.mock("server-only", () => ({}));
vi.hoisted(() => {
  process.env.APP_URL = "https://lookout.test";
});
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://lookout.test" }) }));
let current: typeof schema.users.$inferSelect | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionUser: async () => current, refreshSession: async () => {} }));

const { GET, POST } = await import("./route");

const get = async () => {
  const res = await GET(new Request("https://lookout.test/api/survey"), {});
  return { status: res.status, data: await res.json() };
};
const post = (data: unknown) =>
  POST(
    new Request("https://lookout.test/api/survey", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof data === "string" ? data : JSON.stringify(data),
    }),
    {},
  );
const ago = (d: number) => new Date(Date.now() - d * 864e5);
const user = async (email: string) => (await db.insert(schema.users).values({ email, createdAt: ago(30) }).returning())[0];
const question = async (prompt: string, p: Partial<typeof schema.surveyQuestions.$inferInsert> = {}) =>
  (await db.insert(schema.surveyQuestions).values({ kind: "text", prompt, ...p }).returning())[0];
const answers = () => db.select({ userId: schema.surveyAnswers.userId, answer: schema.surveyAnswers.answer }).from(schema.surveyAnswers);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path.resolve(__dirname, "../../../../drizzle") });
});
afterAll(async () => {
  await pg.close();
});
beforeEach(async () => {
  await db.delete(schema.surveyAnswers);
  await db.delete(schema.surveyQuestions);
  await db.delete(schema.users);
  current = await user("a@example.com");
});

describe("/api/survey (#5, #2188)", () => {
  it("needs a session for GET and POST", async () => {
    const q = await question("How is it going?");
    current = null;
    expect((await get()).status).toBe(401);
    expect((await post({ questionId: q.id, answer: "Fine" })).status).toBe(401);
    expect(await answers()).toEqual([]);
  });

  it("shows the due question, then records the answer for the session's person only", async () => {
    const q = await question("How is it going?");
    const other = await user("b@example.com");
    expect(await get()).toEqual({ status: 200, data: { question: { id: q.id, kind: "text", prompt: "How is it going?", options: [] } } });

    const res = await post({ questionId: q.id, answer: "Fine" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await answers()).toEqual([{ userId: current!.id, answer: "Fine" }]);
    expect((await get()).data).toEqual({ question: null });

    // The other person still gets the question.
    current = other;
    expect((await get()).data.question?.id).toBe(q.id);
  });

  it("records a skip as a null answer", async () => {
    const q = await question("Anything else?");
    expect((await post({ questionId: q.id, answer: null })).status).toBe(200);
    expect(await answers()).toEqual([{ userId: current!.id, answer: null }]);
    expect((await get()).data).toEqual({ question: null });
  });

  it("answers 400 for bad input and saves nothing", async () => {
    const q = await question("How is it going?");
    expect((await post({ questionId: "not-a-uuid", answer: "Fine" })).status).toBe(400);
    expect((await post({ questionId: q.id })).status).toBe(400);
    expect((await post({ questionId: q.id, answer: 5 })).status).toBe(400);
    expect((await post({ questionId: q.id, answer: "x".repeat(5001) })).status).toBe(400);
    const bad = await post("{not json");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Expected JSON" });
    expect(await answers()).toEqual([]);
    expect((await post({ questionId: q.id, answer: "x".repeat(5000) })).status).toBe(200);
  });

  it("passes on the store's 404 for a closed question and 400 for a bad choice", async () => {
    const off = await question("Off", { active: false });
    const pick = await question("Pick", { kind: "choice", options: ["Yes", "No"] });
    expect((await post({ questionId: off.id, answer: "x" })).status).toBe(404);
    expect((await post({ questionId: "00000000-0000-0000-0000-000000000000", answer: "x" })).status).toBe(404);
    const res = await post({ questionId: pick.id, answer: "Maybe" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Pick one of the choices." });
    expect(await answers()).toEqual([]);
  });
});
