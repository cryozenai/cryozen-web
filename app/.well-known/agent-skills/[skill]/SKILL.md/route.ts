import { agentSkills, findSkill, skillMarkdown } from "@/lib/agent-skills";
import { markdownResponse } from "@/lib/agents";

// Each published skill's SKILL.md, byte for byte what the index's digest hashes.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return agentSkills.map((s) => ({ skill: s.name }));
}

export async function GET(_request: Request, { params }: RouteContext<"/.well-known/agent-skills/[skill]/SKILL.md">) {
  const skill = findSkill((await params).skill);
  // dynamicParams = false already 404s unknown skills; this keeps the type narrow.
  if (!skill) return new Response("Not found", { status: 404 });
  return markdownResponse(skillMarkdown(skill), null);
}
