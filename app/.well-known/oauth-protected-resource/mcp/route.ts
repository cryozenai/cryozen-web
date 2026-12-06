import { jsonResponse } from "@/lib/agents";
import { protectedResourceMetadata, RESOURCES } from "@/lib/oauth";

// RFC 9728 metadata for /mcp (lib/oauth.ts RESOURCES).
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(protectedResourceMetadata(RESOURCES[1].resource), "application/json");
}
