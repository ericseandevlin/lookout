import { z } from "zod";
import { authed, body, HttpError, json } from "@/lib/api";
import { featureOn } from "@/lib/features";
import { track } from "@/lib/eventStore";
import { createMcpToken, listMcpTokens } from "@/lib/mcp/tokens";

/** Tokens for AI assistants, managed from Settings (#2351). */
export const GET = authed(async (_req, { user }) => {
  if (!featureOn("MCP")) throw new HttpError(404, "Not found");
  return json({ tokens: await listMcpTokens(user.id) });
});

const Input = z.object({
  name: z.string().trim().min(1, "Give it a name, like the assistant it's for.").max(60),
  scope: z.enum(["read", "write"]),
});

/** Make a token. The plain token is in this response only. */
export const POST = authed(async (req, { user }) => {
  if (!featureOn("MCP")) throw new HttpError(404, "Not found");
  const { name, scope } = await body(req, Input);
  const made = await createMcpToken(user.id, name, scope);
  await track(user.id, "settings_change", "mcp_token", { scope });
  return json(made);
});
