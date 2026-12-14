import { z } from "zod";
import { authed, body, HttpError, json } from "@/lib/api";
import { hasPassword, NewPassword, setPassword } from "@/lib/auth/password";
import { rateLimit } from "@/lib/ratelimit";

const Input = z.object({ password: z.string() });

/** Settings > Password (#2341): whether one is set. Never the hash. */
export const GET = authed(async (_req, { user }) => json({ set: await hasPassword(user.id) }));

/**
 * Set or change the password. The session is the proof, so a forgotten password is fixed by signing in with an
 * email link and setting a new one here.
 */
export const PUT = authed(async (req, { user }) => {
  if (!await rateLimit(`password-set:${user.id}`, 10, 60 * 60_000)) throw new HttpError(429, "Too many changes. Try again in an hour.");
  const parsed = NewPassword.safeParse((await body(req, Input)).password);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Choose a different password.");
  await setPassword(user.id, parsed.data);
  return json({ ok: true });
});
