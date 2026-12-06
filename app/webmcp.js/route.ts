import { webMcpScript } from "@/lib/webmcp-script";

// The WebMCP registration script every page loads (lib/webmcp-script.ts).
export const dynamic = "force-static";

export function GET() {
  return new Response(webMcpScript(), {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}
