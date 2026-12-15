# Lookout for AI assistants (MCP)

Lookout runs an [MCP](https://modelcontextprotocol.io) server, so an AI assistant you already use can read your board, sort finds, add a job by link, run your search and start application drafts. It can't approve an answer, send an application or delete anything. Those stay in Lookout, with you.

It's behind the `FEATURE_MCP` switch (#2351). With it on, Settings has an AI assistants section.

## Connect an assistant

1. In Lookout, open **Settings**, then **AI assistants**.
2. Name the token after the assistant it's for and pick **Read only** or **Read and change**. Make one token per assistant, so you can revoke one without the others.
3. Copy the token. It's shown once. Lookout keeps only a hash of it.
4. Add the server to your assistant. The address is your Lookout's address plus `/api/mcp`, for example `https://lookout.ericdevlin.co/api/mcp`.

| Assistant | How | Status |
| --- | --- | --- |
| Claude Code | The plugin in [integrations/claude](../integrations/claude), or `claude mcp add --transport http lookout <address> --header "Authorization: Bearer <token>"` | Works with tokens |
| Codex | [integrations/codex/config.toml](../integrations/codex/config.toml): `url` plus `bearer_token_env_var` | Works with tokens |
| Cursor | [integrations/cursor/mcp.json](../integrations/cursor/mcp.json) in `~/.cursor/mcp.json` | Works with tokens |
| Gemini CLI | [integrations/gemini/settings.json](../integrations/gemini/settings.json) in `~/.gemini/settings.json` | Works with tokens |
| Claude (web, desktop, mobile) custom connectors | Needs OAuth sign-in | Second pass, below |
| ChatGPT apps and connectors | Needs OAuth sign-in (or no auth) | Second pass, below |

Keep the token in an environment variable (`LOOKOUT_TOKEN`), not in a file you commit.

## Tools

| Tool | What it does | Token |
| --- | --- | --- |
| `list_searches` | Your searches, which is active, its stages, and the latest run | Read |
| `list_finds` | Finds on the board, newest first. Filter by stage, pinned, unseen, lowest score. Archived finds only when asked | Read |
| `get_find` | One find: why it matched, the gaps, your notes, the posting text | Read |
| `triage_find` | Pin, archive, move stage, replace notes, mark not a fit. Same checks as the board | Read and change |
| `add_find_by_url` | Add a job by its link. Same 20 a day as the board | Read and change |
| `run_search` | Search now. Same 3 a day and AI budget as the board | Read and change |
| `list_applications` | Application drafts and their status | Read, auto-apply accounts |
| `get_application` | One draft's questions, latest answers and which you approved. Self-identification answers are never included | Read, auto-apply accounts |
| `draft_application` | Start a draft for a find. Nothing is sent | Read and change, auto-apply accounts |

Read-only tokens don't see the change tools at all. Tools that change the board are marked as not read-only, so Claude and ChatGPT ask you before calling them.

Not offered on purpose: approving items, submitting, cancelling or deleting applications, deleting finds or the account, profile and resume changes, admin.

The skill in [integrations/claude/skills/lookout-board](../integrations/claude/skills/lookout-board/SKILL.md) tells an assistant how to work the board well: check before changing, ask before archiving many, never say an application was sent. It's plain Markdown in the Agent Skills format, so Codex and other assistants that read skills can use it too.

## How it works

- `POST /api/mcp`, JSON-RPC, JSON responses only. No streaming and no session, so any server instance can answer.
- Speaks both MCP eras: modern clients (2026-07-28: version in each request's `_meta`, `server/discover`) and legacy clients that open with `initialize` (2025-11-25, 2025-06-18, 2025-03-26). An unknown version gets error `-32022` with the supported list. A `MCP-Protocol-Version` or `Mcp-Method` header that disagrees with the body gets `-32020`.
- `GET` and `DELETE` answer 405, which tells clients there's no event stream.
- Auth is `Authorization: Bearer lkm_...`. A missing or bad token gets 401 with `WWW-Authenticate: Bearer`. A disabled account is refused. An `Origin` header, when a browser sends one, must be one of Lookout's own.
- 600 requests an hour per person, on top of each tool's own limits.
- Tools call the same code as the board's routes (`src/lib/boardActions.ts`), so limits, stage rules and events match. Code: `src/lib/mcp/`.

## Second pass: OAuth, for Claude connectors and ChatGPT

Claude's custom connectors (web, desktop, mobile) and ChatGPT only connect with OAuth, so a token pasted in a header won't do there. The plan, kept out of the first pass to keep it small:

1. Lookout becomes its own OAuth 2.1 authorization server. Sign-in is the existing email link; the consent page says which assistant is asking and whether it wants read or read and change.
2. `/.well-known/oauth-protected-resource` (RFC 9728) names `/api/mcp` as the resource and Lookout as the authorization server. The 401 from `/api/mcp` adds `resource_metadata="<that URL>"` to `WWW-Authenticate`.
3. `/.well-known/oauth-authorization-server` (RFC 8414) lists the endpoints, `S256` PKCE only, and `token_endpoint_auth_methods_supported` including `none`.
4. Client registration both ways: Client ID Metadata Documents (`client_id_metadata_document_supported: true`), which Claude prefers, and Dynamic Client Registration (RFC 7591) for clients that still use it.
5. Redirect URIs: `https://claude.ai/api/mcp/auth_callback`, ChatGPT's connector callback, and loopback on any port for desktop tools.
6. Access tokens are the same `mcp_tokens` rows with a client id and expiry; refresh tokens rotate, and a reused one revokes the chain. Settings lists them next to personal tokens, so one Revoke button covers both.
7. Self-hosted Lookout gets this too, at its own address. No shared identity service.

Until then, ChatGPT and claude.ai can't connect. Personal tokens cover the coding assistants.

## Publishing

Nothing here is published to a plugin marketplace or MCP registry yet. That waits for Eric's go-ahead.
