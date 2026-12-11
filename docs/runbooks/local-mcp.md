# Use Quire from a local MCP client

A local agent can list your projects, search and edit source, and queue a compile. Quire applies your project role and attributes writes to your account. Edits take effect immediately and appear in connected editors and project history.

## Sign in

Use a Quire checkout with its dependencies installed and a running Quire instance that includes the MCP file-edit endpoint. From the checkout, run the following command with your Quire public origin and account email.

```sh
bun run mcp:login https://quire.example.org you@example.org
```

Enter your password at the hidden prompt. For a local development server, use its configured public origin, usually `http://localhost:5173`. Remote connections require HTTPS. The login command uses Quire's password sign-in policy. Accounts required to use SSO cannot sign in with this command.

The command stores a separate Quire account session in `~/.config/quire/mcp.json` or under `$XDG_CONFIG_HOME/quire`. On Unix the file is readable only by its owner. Treat it like a signed-in browser session. For separate clients or accounts, set `QUIRE_MCP_CONNECTION` to an absolute file path for both sign-in and server startup. Keep it outside project directories.

## Connect a client

Add this server to your MCP client's configuration. Replace both paths with absolute paths to the same checkout. The client launches the process and communicates over standard input and output.

```json
{
  "mcpServers": {
    "quire": {
      "command": "/absolute/path/to/Quire/node_modules/.bin/bun",
      "args": ["/absolute/path/to/Quire/apps/mcp/server.ts"]
    }
  }
}
```

For a client with a different config format, use the same command and arguments for a stdio server. Start a new agent session and ask it to list your Quire projects.

## Edit and compile

| Tool | What to use it for |
| --- | --- |
| `list_projects` | Find a project you can access and its default branch. Follow `nextCursor` for more results. |
| `list_files` | Get file IDs, paths and the current branch revision. |
| `search_files` | Find text on the selected branch. |
| `read_file` | Read editable source and get the file's revision and epoch. |
| `create_file` | Create a text file with the branch revision from `list_files`. |
| `edit_file` | Replace a range in the file version you read. Offsets count UTF-16 code units. The end is exclusive. |
| `compile_project` | Queue a build of the selected branch revision with the project's compiler settings. |
| `get_compile` | Check the job's status, diagnostics and artifact metadata. |

For example, ask the agent to find a particular section in your paper, update its heading and compile the result. If another editor changes the file, the agent must read the new version before applying its edit. Each mutation takes a UUID request ID. If a response is lost, retry with the same ID and arguments.

## Revoke or renew access

In Quire account settings, open **Sign-in & SSO**, find **Quire local MCP** in **Active sessions**, and choose **Revoke session**. Quire's normal session lifetime is seven days. To renew, run `mcp:login` again and restart the MCP server in your client.
