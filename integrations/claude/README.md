# Lookout for Claude Code

A plugin that connects Claude Code to your Lookout board through the MCP server, plus a skill that tells Claude how to work the board.

1. In Lookout, open Settings, then AI assistants, and make a token. Pick Read only or Read and change.
2. Set two environment variables where you run Claude Code:

   ```sh
   export LOOKOUT_TOKEN=lkm_...
   export LOOKOUT_URL=https://your-lookout.example.com   # leave out for the hosted version
   ```

3. Add the plugin from a clone of this repo:

   ```sh
   claude plugin marketplace add ./integrations/claude
   claude plugin install lookout@lookout
   ```

Without the plugin, you can add just the server:

```sh
claude mcp add --transport http lookout "$LOOKOUT_URL/api/mcp" --header "Authorization: Bearer $LOOKOUT_TOKEN"
```

See [docs/mcp.md](../../docs/mcp.md) for the tools and for other assistants.
