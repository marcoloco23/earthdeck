// The one way the deterministic layer reaches data: an earthdeck tool, called by name on the
// MCP server running in this process (the InMemoryTransport trick `earthdeck demo` uses).
// The sweep, `earthdeck recheck` and `earthdeck reproduce` all get their ToolCall here, so a
// recheck or a reproduction asks the sources through exactly the code a sweep does.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../index.js";
import { ToolError, type ToolCall } from "./rules/types.js";

/** Start the server in-process and return a ToolCall onto it (parsed JSON result; throws ToolError). */
export async function inProcessToolCall(clientName: string): Promise<{ call: ToolCall; close(): Promise<void> }> {
  const server = buildServer();
  const [st, ct] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: clientName, version: "1.0.0" });
  await Promise.all([server.connect(st), client.connect(ct)]);

  const call: ToolCall = async (tool, a) => {
    const res = await client.callTool({ name: tool, arguments: a }, undefined, { timeout: 120_000 });
    const texts = (res.content as { type: string; text?: string }[]).filter((c) => c.type === "text" && typeof c.text === "string");
    const text = texts[texts.length - 1]?.text ?? "";
    if (res.isError) {
      const d = errorDetail(text);
      throw new ToolError(tool, d.message, d.status, d.body);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ToolError(tool, "non-JSON result");
    }
  };
  return {
    call,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

/** The tool's error message, plus the upstream status/body when `errorResult` reported them. */
function errorDetail(text: string): { message: string; status?: number; body?: unknown } {
  try {
    const j = JSON.parse(text) as { error?: string; status?: number; body?: unknown };
    if (j.error) return { message: j.error, ...(typeof j.status === "number" ? { status: j.status } : {}), ...(j.body !== undefined ? { body: j.body } : {}) };
  } catch {
    /* plain text */
  }
  return { message: text.split("\n")[0]?.slice(0, 200) ?? "error" };
}
