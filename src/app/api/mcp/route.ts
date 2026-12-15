import { json } from "@/lib/api";
import { canUseAutoApply } from "@/lib/apply";
import { ERR, handleMcp } from "@/lib/mcp/protocol";
import { mcpRoute } from "@/lib/mcp/tokens";
import { MCP_TOOLS } from "@/lib/mcp/tools";

/**
 * The MCP server (#2351): Claude, Codex, Cursor and other assistants work the board with a token from Settings.
 * Stateless JSON over POST. GET and DELETE aren't exported, so they answer 405, which tells clients there's no stream.
 */
export const POST = mcpRoute(async (req, { user, scope }) => {
  const msg = await req.json().catch(() => undefined);
  if (msg === undefined) return json({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "Expected JSON" } }, { status: 400 });
  const reply = await handleMcp(msg, req.headers, { userId: user.id, scope, autoApply: canUseAutoApply(user) }, MCP_TOOLS);
  return reply.body === undefined ? new Response(null, { status: reply.status }) : json(reply.body, { status: reply.status });
});
