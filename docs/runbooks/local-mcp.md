# Use Quire from a local MCP client

A local agent can edit Quire source, manage files, open review threads and control compilation. Quire attributes changes to the person who issued the credential. A project grant limits the agent to one project and branch, including when the credential is used directly against the Quire API.

## Connect with a project grant

1. Sign in to Quire and open **Settings → MCP credentials**. Browser sign-in supports your deployment's usual sign-in method, including SSO.
2. Name the agent, choose the project and branch, and set an expiry of 1 to 30 days. Read access is selected by default. Add the permissions the agent needs. Each account can have up to 20 active grants.
3. Create the grant and copy the token while it is visible.
4. From a Quire checkout with dependencies installed, run the command below. Paste the token at the hidden prompt.

```sh
bun run mcp:connect https://quire.example.org
```

Use the configured public origin of the instance that issued the grant. Local development usually uses `http://localhost:5173`. Remote connections require HTTPS. The command verifies the credential with that instance and saves it in `~/.config/quire/mcp.json` or under `$XDG_CONFIG_HOME/quire`. On Unix the file is readable only by its owner.

To use different grants for different agents, set `QUIRE_MCP_CONNECTION` to a different absolute file path for each agent. Set it both when running `mcp:connect` and in that MCP server's environment. Keep credential files outside your project directories.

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

## Permissions and tools

A scoped connection uses the configured project and branch when the agent omits them. Tool discovery reflects the grant's permissions. Each operation also requires the corresponding permission from your current Quire project role.

| Grant permission | Tools | What the agent can do |
| --- | --- | --- |
| Read | `list_projects`, `list_files`, `read_file`, `search_files`, `list_history`, `list_threads` | Discover the granted project, read editable text and inspect branch history and discussions. |
| Edit | `create_file`, `create_folder`, `edit_file`, `move_file` | Create files and folders, replace a text range, and move or rename entries. |
| Delete | `delete_file` | Delete a file or folder, including its descendants. |
| Review | `create_thread` | Open a discussion on the branch under your name. |
| Compile | `compile_project`, `get_compile`, `cancel_compile` | Queue a build, read its diagnostics and artifact metadata, and cancel a job on this branch. |

For example, grant Read and Review to an agent that should locate unfinished sections and leave comments. Grant Edit and Compile to an agent that should revise source and check the result. File and folder controls use the branch revision from `list_files`. Text edits use the file revision and epoch from `read_file`. Their start and exclusive end count UTF-16 code units. On a conflict, read the current state before deciding whether to retry. For tools that accept a request ID, retry a lost response with the same UUID and arguments. For a move or deletion with a lost response, check the file tree first. Scoped compile responses omit PDF comparison artifacts, which can combine source material from two branches. To cancel a build, call `get_compile` with `includeVersion: true` and pass the returned version to `cancel_compile`.

## Revoke or replace a grant

Open **Settings → MCP credentials** and revoke the named grant. Future calls from running clients lose access. Deleting a project also revokes its credentials, including when an administrator later restores the project. To change a grant's scope, create a replacement, run `mcp:connect` with its token, restart the MCP process, and revoke the old grant.

## Account-wide connections

The original password command still creates an account-wide session. Its tools can operate across the projects and branches allowed by your account.

```sh
bun run mcp:login https://quire.example.org you@example.org
```

Enter the password at the hidden prompt. Password sign-in must be enabled for the account. These sessions last seven days. Revoke them in **Settings → Sign-in & SSO → Active sessions** under **Quire local MCP**. If you replace an account-wide connection with a scoped credential, revoke the old session there as well.
