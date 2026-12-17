import { z } from "zod";
import { authed, HttpError, json } from "@/lib/api";
import { featureOn } from "@/lib/features";
import { revokeMcpToken } from "@/lib/mcp/tokens";

type Ctx = { params: Promise<{ id: string }> };

/** Revoke one assistant token (#2351). The assistant using it loses access on its next call. */
export const DELETE = authed<Ctx>(async (_req, { user, params }) => {
  if (!featureOn("MCP")) throw new HttpError(404, "Not found");
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success || !(await revokeMcpToken(user.id, id))) throw new HttpError(404, "Not found");
  return json({ ok: true });
});
