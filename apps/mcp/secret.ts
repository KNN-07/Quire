import { createInterface } from "node:readline";
import { Writable } from "node:stream";

export async function readSecret(prompt: string, required: string): Promise<string> {
  const terminal = process.stdin.isTTY;
  if (terminal) process.stderr.write(prompt);
  const lines = createInterface({ input: process.stdin, terminal, historySize: 0,
    output: new Writable({ write(_chunk, _encoding, done) { done(); } }) });
  lines.once("SIGINT", () => lines.close());
  try {
    for await (const line of lines) {
      if (line.length) return line;
      break;
    }
    throw new Error(required);
  } finally {
    lines.close();
    if (terminal) process.stderr.write("\n");
  }
}
