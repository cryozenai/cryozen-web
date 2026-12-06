import { CONTENT_SIGNAL, markdownPath, SEARCH_PATH } from "@/lib/agents";
import { searchSite, ToolInputError } from "@/lib/mcp";
import { authenticate, RESOURCES } from "@/lib/oauth";
import { SEARCH_LIMIT_DEFAULT, SEARCH_LIMIT_MAX } from "@/lib/site-tools";
import { site } from "@/lib/site";

/*
 * Search for Agents: GET /.well-known/search?q=<query> answers in Markdown with
 * the best-matching pages, from the same search as the MCP `search` tool
 * (lib/mcp.ts). Advertised in each page's <head> and Markdown front matter.
 */
export const dynamic = "force-dynamic";

function markdown(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": status === 200 ? "public, max-age=300, s-maxage=3600" : "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "WWW-Authenticate",
      "Content-Signal": CONTENT_SIGNAL,
      Vary: "Authorization",
    },
  });
}

const usage = `Send \`GET ${site.url}${SEARCH_PATH}?q=<words>\`, optionally with \`&limit=1\` to \`${SEARCH_LIMIT_MAX}\`.`;

export async function GET(request: Request) {
  const caller = await authenticate(request, RESOURCES[0]);
  if (caller instanceof Response) return caller;
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? params.get("query") ?? "").trim();
  if (query === "") return markdown(`# Search ${site.domain}\n\nNo query given. ${usage}\n`, 400);
  const limitParam = params.get("limit");
  const limit = limitParam === null ? SEARCH_LIMIT_DEFAULT : Number(limitParam);
  if (!Number.isInteger(limit) || limit < 1 || limit > SEARCH_LIMIT_MAX) {
    return markdown(`# Search ${site.domain}\n\n\`limit\` must be a whole number from 1 to ${SEARCH_LIMIT_MAX}.\n`, 400);
  }
  let results;
  try {
    results = searchSite(query, limit);
  } catch (error) {
    if (!(error instanceof ToolInputError)) throw error;
    return markdown(`# Search ${site.domain}\n\n${error.message} ${usage}\n`, 400);
  }
  const heading = `# Search results for: ${JSON.stringify(query)}`;
  if (results.length === 0) return markdown(`${heading}\n\nNo page on ${site.domain} matches. Try other words.\n`, 200);
  const items = results.map(
    (r, i) => `## ${i + 1}. [${r.title}](${r.url})\n\n${r.snippet}\n\nMarkdown: ${site.url}${markdownPath(r.id)}`,
  );
  return markdown(`${heading}\n\n${results.length} result${results.length === 1 ? "" : "s"} on ${site.domain}.\n\n${items.join("\n\n")}\n`, 200);
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization" },
  });
}
