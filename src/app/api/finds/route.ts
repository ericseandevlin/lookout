import { z } from "zod";
import { authed, body, json } from "@/lib/api";
import { addFindByUrl } from "@/lib/boardActions";

const Input = z.object({ url: z.string().trim().url().max(1000).refine((u) => /^https?:\/\//i.test(u), "Use an http(s) link") });

/** Manual add, to the active search's board (#8). Runs in the background; the client polls /api/state until `running` clears. */
export const POST = authed(async (req, { user }) => {
  const { url } = await body(req, Input);
  await addFindByUrl(user.id, url);
  return json({ ok: true }, { status: 202 });
});
