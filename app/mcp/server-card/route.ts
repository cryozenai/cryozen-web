import { jsonResponse } from "@/lib/agents";
import { serverCard } from "@/lib/mcp";

// The MCP Server Card where SEP-2127 recommends it: the endpoint URL plus /server-card.
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(serverCard(), "application/mcp-server-card+json");
}
