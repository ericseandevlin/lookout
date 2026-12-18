import { and, eq, sql } from "drizzle-orm";
import { track } from "@/lib/eventStore";
import { z } from "zod";
import { authed, body, HttpError, json } from "@/lib/api";
import { db, schema } from "@/lib/db";
import { LinkUrl } from "@/lib/validators";
import { readLink } from "@/lib/agent/links";

export const POST = authed(async (req, { user }) => {
  const { url } = await body(req, z.object({ url: LinkUrl }));
  // Next after the last one, not the count: after two deletes the count is below the last position, and the new link
  // went to the top of Profile and of what the search reads (#2701).
  const [{ n, next }] = await db
    .select({ n: sql<number>`count(*)::int`, next: sql<number>`coalesce(max(${schema.materials.position}) + 1, 0)::int` })
    .from(schema.materials)
    .where(and(eq(schema.materials.userId, user.id), eq(schema.materials.kind, "link")));
  if (n >= 30) throw new HttpError(400, "That's the most links you can add.");
  const [row] = await db
    .insert(schema.materials)
    .values({ userId: user.id, kind: "link", url, position: next })
    .returning();
  void readLink(row.id, url).catch((e) => console.error("link read failed", e));
  await track(user.id, "material_upload", "link");
  return json({ link: { id: row.id, url, kind: null, status: "scanning", note: null } });
});
