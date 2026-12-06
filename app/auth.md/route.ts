import { markdownResponse } from "@/lib/agents";
import { authMd } from "@/lib/auth-md";

// How agents authenticate (https://github.com/workos/auth.md): lib/auth-md.ts.
export const dynamic = "force-static";

export function GET() {
  return markdownResponse(authMd(), null);
}
