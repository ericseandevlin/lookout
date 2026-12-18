import { authed, json } from "@/lib/api";
import { searchNow } from "@/lib/boardActions";

/** "Search now". Limited to a few a day per user on top of the spend caps. Runs the active search (#8). */
export const POST = authed(async (_req, { user }) => {
  await searchNow(user.id);
  return json({ ok: true }, { status: 202 });
});
