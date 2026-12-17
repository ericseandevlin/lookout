import { z } from "zod";
import { authed, body, HttpError, json } from "@/lib/api";
import { updateFind } from "@/lib/boardActions";

const Patch = z.object({
  /** Which search's board this find is on (#8); the same posting can sit on two boards. */
  searchId: z.string().uuid().optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  /** Which stage depends on the find's kind (#8); validated against its kind's stages in updateFind. */
  stage: z.string().trim().min(1).max(40).optional(),
  notes: z.string().max(20_000).optional(),
  seen: z.literal(true).optional(),
  /** "Not a fit" reason; null clears it (e.g. on restore). */
  feedback: z.string().trim().max(80).nullable().optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = authed<Ctx>(async (req, { user, params }) => {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) throw new HttpError(404, "Not found");
  await updateFind(user.id, id, await body(req, Patch));
  return json({ ok: true });
});
