/**
 * Agent Skills (https://agentskills.io) that cryozen.ai publishes, and their
 * discovery index at /.well-known/agent-skills/index.json (Agent Skills
 * Discovery RFC v0.2.0, https://github.com/cloudflare/agent-skills-discovery-rfc).
 *
 * Each skill is a SKILL.md built from the data the pages render, like the
 * Markdown twins (lib/agents.ts): installation from lib/platforms, instance
 * access from the text auth.md serves, and the site's agent interfaces from
 * the constants that serve them. The index's digest is the SHA-256 of the exact
 * bytes each SKILL.md route returns, both computed from `skillMarkdown`.
 */
import { createHash } from "node:crypto";
import {
  A2A_CARD_PATH,
  A2A_PATH,
  abs,
  AGENT_SKILLS_INDEX_PATH,
  AI_CATALOG_PATH,
  API_CATALOG_PATH,
  AUTH_MD_PATH,
  instanceApiAccess,
  markdownPath,
  MCP_PATH,
  MCP_SERVER_CARD_PATH,
  SEARCH_PATH,
} from "@/lib/agents";
import { platforms } from "@/lib/platforms";
import { latestAssetUrl, latestReleaseUrl, site } from "@/lib/site";
import { openPageTool, siteTools } from "@/lib/site-tools";

export const AGENT_SKILLS_SCHEMA = "https://schemas.agentskills.io/discovery/0.2.0/schema.json";

export interface AgentSkill {
  /** Lowercase letters, digits and hyphens; also the skill's directory name. */
  name: string;
  /** What the skill does and when to use it: what an agent reads to decide. */
  description: string;
  /** Two to five things a person might ask that this skill answers (ai-catalog.json). */
  representativeQueries: string[];
  body: () => string;
}

export const skillPath = (name: string) => `/.well-known/agent-skills/${name}/SKILL.md`;

function installBody(): string {
  return [
    `# Install ${site.name}`,
    "",
    `${site.name} is self-hosted: the user downloads and runs it, as a desktop app or a Docker stack. There is no hosted account to create. Help the user pick a platform, then walk them through its steps.`,
    "",
    `Every download link below fetches that file from the newest release. If one returns 404, the newest release does not include that file yet: send the user to ${latestReleaseUrl} instead.`,
    "",
    ...platforms.flatMap((p) => [
      `## ${p.name}`,
      "",
      p.summary,
      "",
      ...(p.assetName ? [`Download (${p.fileLabel}): ${latestAssetUrl(p.assetName)}`, ""] : []),
      ...(p.alternates ?? []).map((a) => `- ${a.label}: ${latestAssetUrl(a.assetName)}`),
      ...(p.alternates?.length ? [""] : []),
      "Requirements:",
      "",
      ...p.requirements.map((r) => `- ${r}`),
      "",
      "Steps:",
      "",
      ...p.steps.map((s, i) => `${i + 1}. ${s}`),
      "",
    ]),
    "## More",
    "",
    `- Install page: ${abs("/download")}`,
    `- Deployment (reverse proxy, TLS, backups): ${abs(markdownPath("/docs/operations/deployment"))}`,
    `- Configuration: ${abs(markdownPath("/docs/reference/configuration"))}`,
    `- Troubleshooting: ${abs(markdownPath("/docs/operations/troubleshooting"))}`,
  ].join("\n");
}

function apiBody(): string {
  return [`# Call a ${site.name} instance's HTTP API`, "", instanceApiAccess()].join("\n");
}

function websiteBody(): string {
  const tool = (t: { name: string; description: string }) => `- \`${t.name}\`: ${t.description}`;
  return [
    `# Read ${site.domain} as an agent`,
    "",
    `${site.url} is the website of ${site.name}. Everything on it is public and read-only; nothing needs a key.`,
    "",
    "## Markdown",
    "",
    `- Reading guide: ${abs("/llms.txt")}; every page's full text in one file: ${abs("/llms-full.txt")}`,
    "- Any page with a Markdown version serves it at the page URL plus `.md` (the home page at `/index.md`), and at the page URL itself when the request's `Accept` header names `text/markdown`.",
    "",
    "## MCP server",
    "",
    `Streamable HTTP at ${abs(MCP_PATH)}, stateless, no authentication needed. Server card: ${abs(MCP_SERVER_CARD_PATH)}. Tools:`,
    "",
    ...siteTools.map(tool),
    "",
    "## A2A agent",
    "",
    `JSON-RPC at ${abs(A2A_PATH)} (A2A 1.0 \`SendMessage\` and 0.3 \`message/send\`); card: ${abs(A2A_CARD_PATH)}. Send a question to search, a page path to read it, or \`downloads\`. It answers from the site's own search and pages, not a language model.`,
    "",
    "## Search",
    "",
    `\`GET ${abs(SEARCH_PATH)}?q={query}\` returns the best-matching pages as Markdown.`,
    "",
    "## Authentication",
    "",
    `None needed. Tokens are optional; ${abs(AUTH_MD_PATH)} explains anonymous registration and the OAuth flow.`,
    "",
    "## In a browser (WebMCP)",
    "",
    "Every page registers the same tools with `document.modelContext`, plus:",
    "",
    tool(openPageTool),
    "",
    "## Discovery",
    "",
    `- API catalog (RFC 9727): ${abs(API_CATALOG_PATH)}`,
    `- AI Catalog: ${abs(AI_CATALOG_PATH)}`,
    `- Agent skills: ${abs(AGENT_SKILLS_INDEX_PATH)}`,
    `- Authentication: ${abs(AUTH_MD_PATH)}`,
  ].join("\n");
}

export const agentSkills: readonly AgentSkill[] = [
  {
    name: "install-cryozen",
    description: `Install and start ${site.name}, the self-hosted AI workspace, on macOS, Windows, Linux or Docker: download links, requirements and step-by-step instructions. Use when a user wants to download, install, run or set up ${site.name}.`,
    representativeQueries: [
      `How do I install ${site.name} on my Mac?`,
      `Run ${site.name} with Docker Compose`,
      `Where do I download ${site.name} for Windows or Linux?`,
    ],
    body: installBody,
  },
  {
    name: "cryozen-api",
    description: `Call the HTTP API (/api/v1) of a user's own self-hosted ${site.name} instance: how the user mints a scoped bearer token for an agent and where every endpoint is documented. Use when acting for a user inside their ${site.name} instance.`,
    representativeQueries: [
      `How does an agent authenticate to a ${site.name} instance?`,
      `Create an API token for ${site.name}`,
      `Which endpoints does the ${site.name} API have?`,
    ],
    body: apiBody,
  },
  {
    name: "cryozen-website",
    description: `Read and search ${site.domain}, the ${site.name} website, as an agent: Markdown pages, llms.txt, the read-only MCP server at ${abs(MCP_PATH)} and its tools, and WebMCP. Use to answer questions about ${site.name} from its own documentation.`,
    representativeQueries: [
      `Search the ${site.name} documentation`,
      `Connect to the ${site.name} docs MCP server`,
      `Read the ${site.name} configuration reference as Markdown`,
    ],
    body: websiteBody,
  },
];

export function findSkill(name: string): AgentSkill | undefined {
  return agentSkills.find((s) => s.name === name);
}

/** The exact text served at the skill's SKILL.md URL. */
export function skillMarkdown(skill: AgentSkill): string {
  const yaml = (v: string) => JSON.stringify(v);
  return ["---", `name: ${skill.name}`, `description: ${yaml(skill.description)}`, "---", "", skill.body().trimEnd(), ""].join("\n");
}

/** `sha256:<hex>` of the UTF-8 bytes `skillMarkdown` returns. */
export function skillDigest(skill: AgentSkill): string {
  return `sha256:${createHash("sha256").update(skillMarkdown(skill), "utf8").digest("hex")}`;
}

export function agentSkillsIndex() {
  return {
    $schema: AGENT_SKILLS_SCHEMA,
    skills: agentSkills.map((s) => ({
      name: s.name,
      type: "skill-md",
      description: s.description,
      url: abs(skillPath(s.name)),
      digest: skillDigest(s),
    })),
  };
}
