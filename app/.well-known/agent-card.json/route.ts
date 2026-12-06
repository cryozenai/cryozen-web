import { agentCard } from "@/lib/a2a";
import { jsonResponse } from "@/lib/agents";

// The A2A Agent Card (lib/a2a.ts), where A2A clients look for it.
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(agentCard(), "application/json");
}
