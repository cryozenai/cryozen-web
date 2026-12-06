import { handleMcpPost, MCP_CORS_HEADERS, mcpMethodNotAllowed } from "@/lib/mcp";

/*
 * The cryozen.ai MCP server (lib/mcp.ts): stateless Streamable HTTP, read-only.
 * Dynamic, since every POST is a JSON-RPC call; the pages it reads ship with
 * the function through outputFileTracingIncludes in next.config.ts.
 */
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return handleMcpPost(request);
}

export function GET() {
  return mcpMethodNotAllowed();
}

export function DELETE() {
  return mcpMethodNotAllowed();
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}
