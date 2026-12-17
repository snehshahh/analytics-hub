import "server-only";
import type { Scope } from "./auth";
import { MCP_INSTRUCTIONS, TOOL_ANNOTATIONS, TOOLS, toolErrorMessage } from "./tools";

/** MCP over Streamable HTTP: stateless, JSON responses (same shape as Swar's server). */

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type RpcResponse = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

const ok = (id: RpcRequest["id"], result: unknown): RpcResponse => ({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: RpcRequest["id"], code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

export async function handleRpc(msg: RpcRequest, scopes: Scope[], site?: string): Promise<RpcResponse | null> {
  if (!msg || typeof msg !== "object" || typeof msg.method !== "string") return fail(msg?.id, -32600, "Invalid request");
  if (msg.id === undefined || msg.id === null) return null; // notifications

  const allowed = TOOLS.filter((t) => scopes.includes(t.scope));
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return ok(msg.id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "analytics-hub", title: "Analytics Hub", version: "1.0.0", ...(site ? { websiteUrl: site } : {}) },
        instructions: MCP_INSTRUCTIONS,
      });
    }
    case "ping":
      return ok(msg.id, {});
    case "tools/list":
      return ok(msg.id, {
        tools: allowed.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: TOOL_ANNOTATIONS })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return fail(msg.id, -32602, `Unknown tool: ${name}`);
      if (!scopes.includes(tool.scope)) return fail(msg.id, -32602, `This connection lacks the ${tool.scope} scope. Reconnect and allow it.`);
      const args = msg.params?.arguments ?? {};
      if (typeof args !== "object" || args === null || Array.isArray(args)) return fail(msg.id, -32602, "arguments must be an object");
      // Only the arguments a tool declares: no way to slip in a query, SQL or anything else.
      const known = Object.keys((tool.inputSchema.properties as Record<string, unknown>) ?? {});
      const extra = Object.keys(args).filter((k) => !known.includes(k));
      if (extra.length) return fail(msg.id, -32602, `Unknown argument(s) for ${name}: ${extra.join(", ")}. Allowed: ${known.join(", ") || "none"}.`);
      try {
        const out = await tool.run(args as Record<string, unknown>);
        return ok(msg.id, { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out });
      } catch (e) {
        const message = toolErrorMessage(e);
        if (message.startsWith("Internal error")) console.error(`[mcp] ${name}:`, e instanceof Error ? e.message : e);
        return ok(msg.id, { content: [{ type: "text", text: message }], isError: true });
      }
    }
    default:
      return fail(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}
