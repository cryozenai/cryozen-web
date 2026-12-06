import { jsonResponse } from "@/lib/agents";
import { protectedResourceMetadata, RESOURCES } from "@/lib/oauth";

// RFC 9728 metadata for /a2a (lib/oauth.ts RESOURCES).
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(protectedResourceMetadata(RESOURCES[2].resource), "application/json");
}
