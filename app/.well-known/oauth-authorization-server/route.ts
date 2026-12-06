import { jsonResponse } from "@/lib/agents";
import { authorizationServerMetadata } from "@/lib/oauth";

// RFC 8414 metadata, with the auth.md agent_auth block (lib/oauth.ts).
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(authorizationServerMetadata(), "application/json");
}
