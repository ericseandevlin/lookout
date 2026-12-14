import { z } from "zod";
import { body, clientIp, HttpError, json, publicRoute } from "@/lib/api";
import { checkPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { track } from "@/lib/eventStore";
import { hits, rateLimit } from "@/lib/ratelimit";
import { turnstileSiteKey, verifyTurnstile } from "@/lib/turnstile";
import { findUserByEmail, normalizeEmail, touchLogin } from "@/lib/users";

const Input = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(200), turnstileToken: z.string().max(4096).optional() });

/** Wrong passwords for one email before the bot check shows up (only when Turnstile keys are set). */
export const CHALLENGE_AFTER = 3;

/**
 * Email and password sign-in (#2341). Same limits shape as the email link route, per IP and per email. Every miss
 * gets the same answer, so it can't tell anyone which emails have accounts. A disabled account is only named
 * once the password is right.
 */
export const POST = publicRoute(async (req) => {
  const { email: raw, password, turnstileToken } = await body(req, Input);
  const email = normalizeEmail(raw);
  const ip = await clientIp();
  if (!await rateLimit(`password-ip:${ip}`, 20, 60 * 60_000) || !await rateLimit(`password-email:${email}`, 10, 60 * 60_000)) {
    throw new HttpError(429, "Too many tries. Try again in an hour, or email yourself a sign-in link.");
  }
  const failKey = `password-fail:${email}`;
  const challenge = !!turnstileSiteKey() && (await hits(failKey)) >= CHALLENGE_AFTER;
  if (challenge && !(await verifyTurnstile(turnstileToken, ip))) {
    return json({ error: "Finish the check below, then sign in again.", challenge }, { status: 400 });
  }
  const user = await findUserByEmail(email);
  if (!(await checkPassword(user?.id ?? null, password)) || !user) {
    await rateLimit(failKey, CHALLENGE_AFTER, 60 * 60_000);
    const next = !!turnstileSiteKey() && (await hits(failKey)) >= CHALLENGE_AFTER;
    return json({ error: "Wrong email or password.", challenge: next }, { status: 401 });
  }
  if (user.disabled) throw new HttpError(403, "This account is disabled.");
  await touchLogin(user.id);
  await createSession(user.id);
  await track(user.id, "sign_in", null, { method: "password" });
  return json({ ok: true });
});
