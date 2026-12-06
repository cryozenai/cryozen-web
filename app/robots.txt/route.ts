import { robotsTxt, textResponse } from "@/lib/agents";

// A route rather than app/robots.ts: the metadata API cannot write the
// Content-Signal lines that state the permitted uses (lib/agents.ts).
export const dynamic = "force-static";

export function GET() {
  return textResponse(robotsTxt());
}
