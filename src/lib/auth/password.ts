import "server-only";
import { hash, verify } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db";

/**
 * Password sign-in (#2341). Argon2id with the library defaults (19 MiB, 2 passes, 1 lane), which match the OWASP
 * minimum. The plain password lives only in this request: never logged, never stored, never sent back.
 */
export const MIN_PASSWORD = 10;
export const NewPassword = z
  .string()
  .min(MIN_PASSWORD, { message: `Use at least ${MIN_PASSWORD} characters.` })
  .max(200, { message: "Use 200 characters or fewer." });

export const hashPassword = (password: string) => hash(password);

// Checked against when there is no account or no password, so a miss takes as long as a wrong password.
let dummy: Promise<string> | null = null;

/** True only when the account has a password and this is it. */
export async function checkPassword(userId: string | null, password: string) {
  const [row] = userId ? await db.select({ hash: schema.userPasswords.hash }).from(schema.userPasswords).where(eq(schema.userPasswords.userId, userId)) : [];
  dummy ??= hash("no account has this password");
  const ok = await verify(row?.hash ?? (await dummy), password).catch(() => false);
  return !!row && ok;
}

export async function hasPassword(userId: string) {
  const [row] = await db.select({ userId: schema.userPasswords.userId }).from(schema.userPasswords).where(eq(schema.userPasswords.userId, userId));
  return !!row;
}

export async function setPassword(userId: string, password: string) {
  const h = await hashPassword(password);
  await db
    .insert(schema.userPasswords)
    .values({ userId, hash: h })
    .onConflictDoUpdate({ target: schema.userPasswords.userId, set: { hash: h, updatedAt: new Date() } });
}
