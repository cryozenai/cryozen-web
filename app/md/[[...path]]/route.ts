import { findMarkdownPage, markdownPages, markdownResponse, renderMarkdown } from "@/lib/agents";

/*
 * The Markdown twin of each page that has one (lib/agents.ts). Reached through
 * the rewrites in next.config.ts: the page URL plus .md, or the page URL with
 * an Accept header naming text/markdown. Every twin is prerendered.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

const toPath = (segments: string[] | undefined) => `/${(segments ?? []).join("/")}`;

export function generateStaticParams() {
  return markdownPages().map((p) => ({ path: p.path === "/" ? [] : p.path.slice(1).split("/") }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = toPath((await params).path);
  const page = findMarkdownPage(path);
  // dynamicParams = false already 404s unknown paths; this keeps the type narrow.
  if (!page) return new Response("Not found", { status: 404 });
  return markdownResponse(renderMarkdown(page), page.path);
}
