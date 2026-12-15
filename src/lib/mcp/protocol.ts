import { z } from "zod";
import { HttpError } from "@/lib/api";
import { BRAND } from "@/lib/brand";
import pkg from "../../../package.json";

/**
 * A small, stateless MCP server (#2351). It answers modern clients, which put the protocol version in each request's
 * `_meta` (2026-07-28), and legacy ones that open with `initialize` (2025-11-25 and earlier). JSON responses only:
 * nothing here streams, and no session is kept, so any server instance can answer any request.
 */

export const MODERN_VERSIONS = ["2026-07-28"] as const;
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const SUPPORTED_VERSIONS: string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_SERVER = "io.modelcontextprotocol/serverInfo";

/** JSON-RPC and MCP error codes. */
export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  headerMismatch: -32020,
  unsupportedVersion: -32022,
} as const;

export type McpScope = "read" | "write";
/** Who is calling and what their token and account allow. */
export type McpCtx = { userId: string; scope: McpScope; autoApply: boolean };

export type McpTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodType;
  /** Changes something on the board. Hidden from, and refused to, read-only tokens. */
  write: boolean;
  /** Part of auto-apply, so only for accounts that have it (FEATURE_AUTO_APPLY). */
  autoApply?: boolean;
  /** Hints for clients: ChatGPT and Claude ask the person before calls that aren't read-only. */
  annotations?: { destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: never, ctx: McpCtx) => Promise<unknown>;
};

export type McpReply = { status: number; body?: unknown };

export const SERVER_INFO = { name: BRAND.name.toLowerCase(), title: BRAND.name, version: pkg.version };

export const INSTRUCTIONS =
  `${BRAND.name} finds jobs for one person and keeps them on a board. Use these tools to read the board, triage finds, ` +
  "add a job link, run the search and start application drafts. The person reviews, approves and sends every " +
  `application in ${BRAND.name} itself: never say an application was sent. Ask the person before archiving or ` +
  "closing several finds at once, and use their words for notes and reasons.";

type Msg = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const rpcError = (id: unknown, code: number, message: string, data?: unknown) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message, ...(data === undefined ? {} : { data }) },
});

/** What tools/list shows for one tool. */
export function describeTool(t: McpTool) {
  const schema = z.toJSONSchema(t.input, { target: "draft-7" }) as Record<string, unknown>;
  delete schema.$schema;
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: schema,
    annotations: {
      title: t.title,
      readOnlyHint: !t.write,
      destructiveHint: t.write ? (t.annotations?.destructiveHint ?? false) : false,
      idempotentHint: t.annotations?.idempotentHint ?? !t.write,
      openWorldHint: t.annotations?.openWorldHint ?? false,
    },
  };
}

/** A tool's result as MCP content: JSON text for every client, structured content for those that read it. */
function toolResult(out: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
    ...(isObj(out) ? { structuredContent: out } : {}),
    isError: false,
  };
}

const toolError = (message: string) => ({ content: [{ type: "text", text: message }], isError: true });

function zodMessage(e: z.ZodError) {
  const i = e.issues[0];
  return i ? `${i.path.join(".") || "arguments"}: ${i.message}` : "Invalid arguments";
}

/** The tools this caller may see and use. */
export const toolsFor = (all: McpTool[], ctx: McpCtx) => all.filter((t) => (ctx.autoApply || !t.autoApply));

async function callTool(params: Record<string, unknown>, ctx: McpCtx, tools: McpTool[]) {
  const tool = toolsFor(tools, ctx).find((t) => t.name === params.name);
  if (!tool) return { error: [ERR.invalidParams, `Unknown tool: ${String(params.name)}`] as const };
  if (tool.write && ctx.scope !== "write") {
    return { result: toolError(`This token is read-only. To let an assistant change the board, make a read and write token in ${BRAND.name} under Settings.`) };
  }
  const args = tool.input.safeParse(params.arguments ?? {});
  if (!args.success) return { result: toolError(zodMessage(args.error)) };
  try {
    return { result: toolResult(await tool.run(args.data as never, ctx)) };
  } catch (e) {
    // The board's own limits and checks come back as text the assistant can pass on.
    if (e instanceof HttpError) return { result: toolError(e.message) };
    if (e instanceof Error && e.name === "BudgetError") return { result: toolError(e.message) };
    console.error("[mcp]", tool.name, e);
    return { result: toolError("Something went wrong. Try again in a minute.") };
  }
}

/** Answer one JSON-RPC message posted to the MCP endpoint. */
export async function handleMcp(raw: unknown, headers: Headers, ctx: McpCtx, all: McpTool[]): Promise<McpReply> {
  if (Array.isArray(raw)) return { status: 400, body: rpcError(null, ERR.invalidRequest, "Batches aren't supported") };
  if (!isObj(raw)) return { status: 400, body: rpcError(null, ERR.invalidRequest, "Expected a JSON-RPC message") };
  const msg = raw as Msg;
  // Notifications and replies to us need no answer.
  if (typeof msg.method !== "string" || msg.id === undefined || msg.id === null) {
    return { status: 202 };
  }
  const { id, method } = msg;
  const params = isObj(msg.params) ? msg.params : {};
  const meta = isObj(params._meta) ? params._meta : {};
  const metaVersion = typeof meta[META_VERSION] === "string" ? (meta[META_VERSION] as string) : null;
  const headerVersion = headers.get("mcp-protocol-version");
  const headerMethod = headers.get("mcp-method");
  const modern = metaVersion !== null;

  if (modern) {
    if (headerVersion && headerVersion !== metaVersion) {
      return { status: 400, body: rpcError(id, ERR.headerMismatch, "MCP-Protocol-Version header doesn't match _meta") };
    }
    if (headerMethod && headerMethod !== method) {
      return { status: 400, body: rpcError(id, ERR.headerMismatch, "Mcp-Method header doesn't match the method") };
    }
  }
  const version = metaVersion ?? (method === "initialize" ? null : headerVersion);
  const ok = modern ? (MODERN_VERSIONS as readonly string[]).includes(version!) : !version || (LEGACY_VERSIONS as readonly string[]).includes(version);
  if (!ok) {
    return { status: 400, body: rpcError(id, ERR.unsupportedVersion, "Unsupported protocol version", { supported: SUPPORTED_VERSIONS, requested: version }) };
  }

  const tools = toolsFor(all, ctx).filter((t) => ctx.scope === "write" || !t.write);
  const done = (result: Record<string, unknown>) => ({
    status: 200,
    body: { jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result, _meta: { [META_SERVER]: SERVER_INFO } } : result },
  });
  const capabilities = { tools: { listChanged: false } };

  switch (method) {
    case "initialize": {
      if (modern) break;
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = (LEGACY_VERSIONS as readonly string[]).includes(asked) ? asked : LEGACY_VERSIONS[0];
      return done({ protocolVersion, capabilities, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
    }
    case "server/discover":
      return done({ supportedVersions: SUPPORTED_VERSIONS, capabilities, instructions: INSTRUCTIONS, ttlMs: 3_600_000, cacheScope: "private" });
    case "ping":
      return done({});
    case "tools/list":
      return done({ tools: tools.map(describeTool), ...(modern ? { ttlMs: 300_000, cacheScope: "private" } : {}) });
    case "tools/call": {
      const r = await callTool(params, ctx, all);
      if ("error" in r && r.error) return { status: 200, body: rpcError(id, r.error[0], r.error[1]) };
      return done(r.result as Record<string, unknown>);
    }
  }
  return { status: modern ? 404 : 200, body: rpcError(id, ERR.methodNotFound, `Method not found: ${method}`) };
}
