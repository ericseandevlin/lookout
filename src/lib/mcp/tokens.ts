import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { allowedOrigins, errorResponse, HttpError, json } from "@/lib/api";
import type { SessionUser } from "@/lib/auth/session";
import { hashToken, newToken } from "@/lib/auth/crypto";
import { BRAND } from "@/lib/brand";
import { db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { featureOn } from "@/lib/features";
import { rateLimit } from "@/lib/ratelimit";
import type { McpScope } from "./protocol";

/**
 * Personal access tokens for AI assistants (#2351). The person makes one per assistant in Settings, read-only or read
 * and write, and can revoke each. Only a hash is stored; the token itself is shown once.
 */

export const MAX_MCP_TOKENS = 10;
const TOKEN = /^Bearer (lkm_[\w-]{20,100})$/;

export type McpTokenInfo = { id: string; name: string; scope: McpScope; createdAt: string; lastUsedAt: string | null };

export async function listMcpTokens(userId: string): Promise<McpTokenInfo[]> {
  const rows = await db.select().from(schema.mcpTokens).where(eq(schema.mcpTokens.userId, userId)).orderBy(desc(schema.mcpTokens.createdAt));
  return rows.map((r) => ({ id: r.id, name: r.name, scope: r.scope, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }));
}

/** Make a token. The plain token is returned once and never stored. */
export async function createMcpToken(userId: string, name: string, scope: McpScope) {
  const existing = await db.select({ id: schema.mcpTokens.id }).from(schema.mcpTokens).where(eq(schema.mcpTokens.userId, userId));
  if (existing.length >= MAX_MCP_TOKENS) throw new HttpError(409, `You can have ${MAX_MCP_TOKENS} assistant tokens. Revoke one you don't use first.`);
  const token = `lkm_${newToken()}`;
  const [row] = await db.insert(schema.mcpTokens).values({ userId, name, scope, tokenHash: hashToken(token) }).returning({ id: schema.mcpTokens.id });
  return { id: row.id, token };
}

export async function revokeMcpToken(userId: string, id: string) {
  const gone = await db.delete(schema.mcpTokens).where(and(eq(schema.mcpTokens.id, id), eq(schema.mcpTokens.userId, userId))).returning({ id: schema.mcpTokens.id });
  return gone.length > 0;
}

/** 401 with the header MCP clients look for, so they know to ask for a token. */
function unauthorized(message: string) {
  return json({ error: message }, { status: 401, headers: { "WWW-Authenticate": `Bearer realm="${BRAND.name}", error="invalid_token"` } });
}

type Handler<C> = (req: Request, ctx: C & { user: SessionUser; scope: McpScope }) => Promise<Response>;

/**
 * Wrap the MCP endpoint: feature switch, bearer token, account not disabled, a generous per-person rate limit, and
 * no browser pages from other sites (an Origin header, when sent, must be one of ours).
 */
export function mcpRoute<C = object>(fn: Handler<C>) {
  return async (req: Request, ctx: C) => {
    try {
      if (!featureOn("MCP")) throw new HttpError(404, "Not found");
      const origin = req.headers.get("origin");
      if (origin && !allowedOrigins(env.appUrl).has(origin)) throw new HttpError(403, "Bad origin");
      const token = req.headers.get("authorization")?.match(TOKEN)?.[1];
      if (!token) return unauthorized(`Send a ${BRAND.name} assistant token as a Bearer header. Make one in Settings.`);
      const [row] = await db
        .select({ user: schema.users, id: schema.mcpTokens.id, scope: schema.mcpTokens.scope })
        .from(schema.mcpTokens)
        .innerJoin(schema.users, eq(schema.users.id, schema.mcpTokens.userId))
        .where(eq(schema.mcpTokens.tokenHash, hashToken(token)));
      if (!row || row.user.disabled) return unauthorized("That token isn't valid. It may have been revoked.");
      if (!await rateLimit(`mcp:${row.user.id}`, 600, 3600_000)) throw new HttpError(429, "Too many requests. Try again in a few minutes.");
      await db.update(schema.mcpTokens).set({ lastUsedAt: new Date() }).where(eq(schema.mcpTokens.id, row.id));
      return await fn(req, { ...ctx, user: row.user, scope: row.scope });
    } catch (e) {
      return errorResponse(e, req);
    }
  };
}
