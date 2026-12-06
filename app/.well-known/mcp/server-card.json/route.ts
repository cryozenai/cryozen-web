import { jsonResponse } from "@/lib/agents";
import { serverCard } from "@/lib/mcp";

// The same card at the well-known path of the earlier SEP-1649 draft (lib/mcp.ts).
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(serverCard(), "application/json");
}
