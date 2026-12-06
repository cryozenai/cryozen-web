import { agentSkillsIndex } from "@/lib/agent-skills";
import { jsonResponse } from "@/lib/agents";

// Agent Skills Discovery index (lib/agent-skills.ts).
export const dynamic = "force-static";

export function GET() {
  return jsonResponse(agentSkillsIndex(), "application/json");
}
