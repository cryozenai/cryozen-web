/**
 * The cryozen.ai MCP server: read-only Model Context Protocol access to this
 * website (lib/site-tools.ts names the tools). It answers over Streamable HTTP
 * at /mcp, statelessly: every POST builds a fresh server and transport, so no
 * session outlives its request and any function instance can serve any call.
 *
 * What the tools read is what the Markdown twins serve (lib/agents.ts), so an
 * agent gets the same words a person reads on the page. The server card that
 * describes it (SEP-2127) is built here too, from the same constants.
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  SUPPORTED_PROTOCOL_VERSIONS,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import { abs, markdownPages, MCP_PATH, renderMarkdown, type MarkdownPage } from "@/lib/agents";
import { authenticate, RESOURCES } from "@/lib/oauth";
import { platforms } from "@/lib/platforms";
import { latestAssetUrl, latestReleaseUrl, site, siteRepoUrl } from "@/lib/site";
import { SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX, siteTools, type SiteToolDefinition } from "@/lib/site-tools";

/** Reverse-DNS, as the server card schema requires; serverInfo uses the same name. */
export const MCP_SERVER_NAME = "ai.cryozen/site";
export const MCP_SERVER_TITLE = `${site.name} website`;
/** The server's own version. Bump it when a tool is added, removed or changes shape. */
export const MCP_SERVER_VERSION = "1.0.0";
const MCP_DESCRIPTION = `Search and read ${site.name}'s docs and product pages, and get download links.`;

const INSTRUCTIONS = `Read-only access to ${site.url}, the website of ${site.name}, a self-hosted AI workspace. Use search to find documentation or product pages, then fetch to read one as Markdown; list_pages lists them all and get_downloads gives install links and steps. This server reads only the website: it cannot reach any CryoZen instance, which runs on the user's own hardware.`;

/* ------------------------------- the tools ------------------------------- */

export class ToolInputError extends Error {}

interface IndexedPage {
  page: MarkdownPage;
  body: string;
  title: string;
  description: string;
  text: string;
}

let indexed: IndexedPage[] | null = null;

/** Every page's text, lowercased once per function instance. */
function searchIndex(): IndexedPage[] {
  indexed ??= markdownPages().map((page) => {
    const body = page.body();
    return {
      page,
      body,
      title: page.title.toLowerCase(),
      description: page.description.toLowerCase(),
      text: body.toLowerCase(),
    };
  });
  return indexed;
}

function countOf(haystack: string, needle: string): number {
  let count = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) count += 1;
  return count;
}

function snippet(entry: IndexedPage, terms: string[]): string {
  const positions = terms.map((t) => entry.text.indexOf(t)).filter((p) => p !== -1);
  const at = positions.length ? Math.min(...positions) : 0;
  const start = Math.max(0, at - 80);
  const raw = entry.body.slice(start, start + 240).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "..." : ""}${raw}${start + 240 < entry.body.length ? "..." : ""}`;
}

export type SearchResult = {
  id: string;
  title: string;
  url: string;
  snippet: string;
};

/**
 * Pages ranked first by how many of the query's words they contain anywhere,
 * then by where: a word in the title outweighs one in the description, which
 * outweighs one in the body (whose repeats count, up to ten).
 */
export function searchSite(query: string, limit = SEARCH_LIMIT_DEFAULT): SearchResult[] {
  const terms = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2))];
  if (terms.length === 0) throw new ToolInputError("query needs at least one word of two or more letters or digits.");
  return searchIndex()
    .map((entry) => {
      let matched = 0;
      let weight = 0;
      for (const t of terms) {
        const inTitle = entry.title.includes(t);
        const inDescription = entry.description.includes(t);
        const inBody = Math.min(countOf(entry.text, t), 10);
        if (inTitle || inDescription || inBody > 0) matched += 1;
        weight += (inTitle ? 10 : 0) + (inDescription ? 4 : 0) + inBody;
      }
      return { entry, matched, weight };
    })
    .filter((r) => r.matched > 0)
    .sort((a, b) => b.matched - a.matched || b.weight - a.weight)
    .slice(0, limit)
    .map(({ entry }) => ({ id: entry.page.path, title: entry.page.title, url: abs(entry.page.path), snippet: snippet(entry, terms) }));
}

/**
 * A page's path from what an agent passes as its id: a path, a cryozen.ai URL,
 * or a Markdown twin's URL. Null for anything on another host.
 */
export function pagePathFromId(id: string): string | null {
  let url: URL;
  try {
    url = new URL(id.trim(), site.url);
  } catch {
    return null;
  }
  if (url.hostname !== site.domain && url.hostname !== `www.${site.domain}`) return null;
  let path = url.pathname;
  if (path === "/index.md") path = "/";
  else if (path.endsWith(".md")) path = path.slice(0, -3);
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path;
}

export type FetchedPage = {
  id: string;
  title: string;
  url: string;
  text: string;
};

export function fetchPage(id: string): FetchedPage {
  const path = pagePathFromId(id);
  const page = path === null ? undefined : markdownPages().find((p) => p.path === path);
  if (!page) {
    throw new ToolInputError(`No readable page at "${id}". Use search or list_pages to find a page id such as /docs/reference/api.`);
  }
  return { id: page.path, title: page.title, url: abs(page.path), text: renderMarkdown(page) };
}

export function listPages() {
  return { pages: markdownPages().map((p) => ({ id: p.path, title: p.title, description: p.description, url: abs(p.path) })) };
}

/** From lib/platforms, the same data the /download page renders. */
export function downloads() {
  return {
    latestRelease: latestReleaseUrl,
    installGuide: abs("/download"),
    note: "Each download link fetches that file from the newest release. A link that returns 404 means the newest release does not include that file: use latestRelease instead.",
    platforms: platforms.map((p) => ({
      id: p.id,
      name: p.name,
      summary: p.summary,
      file: p.fileLabel,
      download: p.assetName ? latestAssetUrl(p.assetName) : null,
      alternates: (p.alternates ?? []).map((a) => ({ label: a.label, download: latestAssetUrl(a.assetName) })),
      requirements: p.requirements,
      steps: p.steps,
    })),
  };
}

type Args = Record<string, unknown>;

function checkArgs(tool: SiteToolDefinition, args: Args): void {
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(tool.inputSchema.properties, key)) throw new ToolInputError(`${tool.name} takes no argument "${key}".`);
  }
  for (const key of tool.inputSchema.required ?? []) {
    if (args[key] === undefined) throw new ToolInputError(`${tool.name} needs "${key}".`);
  }
}

function stringArg(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.trim() === "") throw new ToolInputError(`"${key}" must be a non-empty string.`);
  return value;
}

function limitArg(args: Args): number {
  const value = args.limit ?? SEARCH_LIMIT_DEFAULT;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > SEARCH_LIMIT_MAX) {
    throw new ToolInputError(`"limit" must be a whole number from 1 to ${SEARCH_LIMIT_MAX}.`);
  }
  return value;
}

/**
 * Runs one tool. Bad arguments come back as a tool error the model can read
 * and correct; an unknown tool name is a protocol error, as MCP specifies.
 */
const handlers: Record<string, (args: Args) => Record<string, unknown>> = {
  search: (args) => ({ results: searchSite(stringArg(args, "query"), limitArg(args)) }),
  fetch: (args) => fetchPage(stringArg(args, "id")),
  list_pages: () => listPages(),
  get_downloads: () => downloads(),
};

export function callSiteTool(name: string, args: Args = {}): CallToolResult {
  const tool = siteTools.find((t) => t.name === name);
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : undefined;
  if (!tool || !handler) throw new McpError(ErrorCode.InvalidParams, `Unknown tool: ${name}`);
  try {
    checkArgs(tool, args);
    const result = handler(args);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result };
  } catch (error) {
    if (error instanceof ToolInputError) return { content: [{ type: "text", text: error.message }], isError: true };
    throw error;
  }
}

/* ------------------------------- the server ------------------------------ */

const icon = { src: abs("/icon.svg"), mimeType: "image/svg+xml", sizes: ["any"] };

function createServer(): Server {
  const server = new Server(
    { name: MCP_SERVER_NAME, title: MCP_SERVER_TITLE, version: MCP_SERVER_VERSION, websiteUrl: site.url, icons: [icon] },
    { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: siteTools.map((t) => ({
      ...t,
      annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, (request) => callSiteTool(request.params.name, request.params.arguments ?? {}));
  return server;
}

/**
 * Anyone may call it from anywhere: it is read-only and public, and a bearer
 * token (optional, lib/oauth.ts) travels in a header no browser adds on its
 * own, so there is nothing for a cross-origin caller to borrow.
 */
export const MCP_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

function withHeaders(response: Response, headers: Record<string, string>): Response {
  const merged = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) merged.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}

/** One POST to /mcp: JSON-RPC in, a JSON response out (no SSE stream to hold open). */
export async function handleMcpPost(request: Request): Promise<Response> {
  const caller = await authenticate(request, RESOURCES[1]);
  if (caller instanceof Response) return caller;
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = createServer();
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(request);
    return withHeaders(response, { ...MCP_CORS_HEADERS, "Cache-Control": "no-store" });
  } finally {
    await server.close();
  }
}

/**
 * GET would open a server-to-client SSE stream. This server never sends
 * unprompted messages, so it declines, which Streamable HTTP allows.
 */
export function mcpMethodNotAllowed(): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: send JSON-RPC requests with POST." }, id: null },
    { status: 405, headers: { ...MCP_CORS_HEADERS, Allow: "POST, OPTIONS" } },
  );
}

/* ------------------------------ server card ------------------------------ */

/**
 * The MCP Server Card (SEP-2127, schema at static.modelcontextprotocol.io).
 * Served at /mcp/server-card, where the SEP recommends, and at
 * /.well-known/mcp/server-card.json, where the earlier SEP-1649 draft put it and
 * some scanners still look. `serverInfo`, `transport` and `capabilities` are
 * that draft's fields, kept so those scanners read the card; the schema allows
 * extra members, and every one of them is true of this server.
 */
export function serverCard() {
  const endpoint = abs(MCP_PATH);
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: MCP_SERVER_NAME,
    title: MCP_SERVER_TITLE,
    description: MCP_DESCRIPTION,
    version: MCP_SERVER_VERSION,
    websiteUrl: site.url,
    icons: [icon],
    repository: { source: "github", url: siteRepoUrl },
    remotes: [{ type: "streamable-http", url: endpoint, supportedProtocolVersions: SUPPORTED_PROTOCOL_VERSIONS }],
    serverInfo: { name: MCP_SERVER_NAME, title: MCP_SERVER_TITLE, version: MCP_SERVER_VERSION },
    transport: { type: "streamable-http", endpoint },
    capabilities: { tools: { listChanged: false } },
  };
}
