/**
 * The AI Catalog at /.well-known/ai-catalog.json (https://github.com/Agent-Card/ai-catalog,
 * the manifest Agentic Resource Discovery reads, https://agenticresourcediscovery.org):
 * one entry per agent-facing resource this site publishes, each pointing at the
 * document that describes it in full.
 *
 * Identifiers are `urn:air:<domain>:<namespace>:<name>` and stay fixed once
 * published: a registry keys on them. Media types are the ones both specs list.
 */
import { agentSkills, skillDigest, skillPath } from "@/lib/agent-skills";
import { A2A_AGENT_VERSION, agentCard } from "@/lib/a2a";
import { A2A_CARD_PATH, abs, MCP_PATH, MCP_SERVER_CARD_PATH } from "@/lib/agents";
import { MCP_SERVER_TITLE, MCP_SERVER_VERSION } from "@/lib/mcp";
import { site } from "@/lib/site";

/** The ai-catalog data model's version, which this document follows. */
export const AI_CATALOG_SPEC_VERSION = "0.9";

const urn = (namespace: string, name: string) => `urn:air:${site.domain}:${namespace}:${name}`;

export function aiCatalog() {
  return {
    specVersion: AI_CATALOG_SPEC_VERSION,
    host: {
      displayName: site.name,
      identifier: site.url,
      documentationUrl: abs("/docs"),
      logoUrl: abs("/icon.svg"),
    },
    entries: [
      {
        identifier: urn("mcp", "site"),
        displayName: `${MCP_SERVER_TITLE} MCP server`,
        description: `Read-only MCP server at ${abs(MCP_PATH)}: search and read the ${site.name} documentation and product pages, and get download links. No authentication.`,
        type: "application/mcp-server-card+json",
        url: abs(MCP_SERVER_CARD_PATH),
        version: MCP_SERVER_VERSION,
        tags: ["documentation", "search", "self-hosted", "ai-workspace"],
        representativeQueries: [
          `Search the ${site.name} documentation`,
          `How do I configure ${site.name} behind a reverse proxy?`,
          `What does the ${site.name} HTTP API offer?`,
          `Download links for the latest ${site.name} release`,
        ],
      },
      {
        identifier: urn("a2a", "docs-agent"),
        displayName: agentCard().name,
        description: agentCard().description,
        type: "application/a2a-agent-card+json",
        url: abs(A2A_CARD_PATH),
        version: A2A_AGENT_VERSION,
        tags: ["documentation", "search", "a2a"],
        representativeQueries: [
          `Ask the ${site.name} docs agent how to deploy ${site.name}`,
          `Agent that answers questions about ${site.name}`,
          `Find the ${site.name} API reference`,
        ],
      },
      ...agentSkills.map((s) => ({
        identifier: urn("skills", s.name),
        displayName: s.name,
        description: s.description,
        type: "application/agent-skills+md",
        url: abs(skillPath(s.name)),
        digest: skillDigest(s),
        tags: ["agent-skill"],
        representativeQueries: s.representativeQueries,
      })),
    ],
  };
}
