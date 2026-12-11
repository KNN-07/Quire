import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

export async function startMcp(path: string, cwd: string) {
  const client = new Client({ name: "quire-acceptance", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [resolve(import.meta.dir, "../../apps/mcp/server.ts")],
    env: { QUIRE_MCP_CONNECTION: path }, cwd,
  });
  try {
    await client.connect(transport);
  } catch (error) {
    await transport.close();
    throw error;
  }
  return {
    client,
    async call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
      const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
      const block = result.content[0];
      if (block?.type !== "text") throw new Error("Expected an MCP text result");
      if (result.isError) throw new Error(block.text);
      return JSON.parse(block.text);
    },
    [Symbol.asyncDispose]: () => client.close(),
  };
}
