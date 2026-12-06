/**
 * The tools cryozen.ai offers AI agents, defined once for both places they are
 * offered: the MCP server at /mcp (lib/mcp.ts) and WebMCP in the visitor's own
 * browser (lib/webmcp-script.ts). The definitions are plain JSON Schema with
 * no server imports, so the browser bundle can carry them.
 *
 * Every tool is read-only and reads only this website: the pages, the docs and
 * the download links. None of them reaches a CryoZen instance, which runs on the
 * user's own hardware at an address this site never learns.
 */

export interface SiteToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
    additionalProperties: false;
  };
}

export const SEARCH_LIMIT_DEFAULT = 5;
export const SEARCH_LIMIT_MAX = 10;

/** The tools both the MCP server and WebMCP offer, in the order they are listed. */
export const siteTools: readonly SiteToolDefinition[] = [
  {
    name: "search",
    title: "Search cryozen.ai",
    description:
      "Search the CryoZen website: its documentation (installation, configuration, the HTTP API, the CLI, deployment, upgrading, troubleshooting), its feature pages and its pricing. Returns the best-matching pages with an id to pass to fetch.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, description: "What to look for, in plain words, e.g. \"docker reverse proxy\"." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: SEARCH_LIMIT_MAX,
          default: SEARCH_LIMIT_DEFAULT,
          description: "How many results to return.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "fetch",
    title: "Read a cryozen.ai page",
    description:
      "Read one page of the CryoZen website as Markdown. Pass an id from search or list_pages (a path such as /docs/reference/api), or the page's full https://cryozen.ai URL.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", minLength: 1, description: "The page's path or URL, e.g. /docs/operations/deployment." },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_pages",
    title: "List cryozen.ai pages",
    description: "List every page of the CryoZen website that can be read with fetch, with its title and a one-line description.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_downloads",
    title: "Get CryoZen downloads",
    description:
      "Get the download link, requirements and install steps for the newest CryoZen release on macOS, Windows and Linux, and the commands for the Docker install.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

/** WebMCP only: it acts on the visitor's browser, which a remote server cannot. */
export const openPageTool: SiteToolDefinition = {
  name: "open_page",
  title: "Open a cryozen.ai page",
  description: "Open a page of the CryoZen website in this browser tab. Pass a path such as /download or /docs/reference/configuration.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", pattern: "^/", description: "The page's path on cryozen.ai, starting with /." },
    },
    required: ["path"],
    additionalProperties: false,
  },
};
