import { json, MCP_PATH, origin, preflight, SCOPES } from "@/lib/mcp/auth";

/** RFC 9728: tells AI apps that /api/mcp needs a sign-in and where to get one. */
export function GET(req: Request) {
  const base = origin(req);
  return json(
    {
      resource: `${base}${MCP_PATH}`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      scopes_supported: [...SCOPES],
      resource_name: "Analytics Hub",
    },
    200,
    { "cache-control": "public, max-age=3600" },
  );
}

export const OPTIONS = preflight;
