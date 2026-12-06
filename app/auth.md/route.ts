import { authMd, markdownResponse } from "@/lib/agents";

// How agents authenticate (https://workos.com/auth-md): lib/agents.ts.
export const dynamic = "force-static";

export function GET() {
  return markdownResponse(authMd(), null);
}
