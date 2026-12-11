import type { Migration } from "@quire/runtime";

const table = `CREATE TABLE identity_mcp_grants (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL, project_id TEXT NOT NULL, branch TEXT NOT NULL, branch_id TEXT NOT NULL,
  permissions_json TEXT NOT NULL
)`;

export const mcpGrantsMigration: Migration = {
  id: "015-a-mcp-grants",
  sql: `${table} STRICT;`,
  postgres: `${table};`,
};
