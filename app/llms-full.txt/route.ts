import { llmsFullTxt, markdownResponse } from "@/lib/agents";

export const dynamic = "force-static";

export function GET() {
  return markdownResponse(llmsFullTxt(), null);
}
