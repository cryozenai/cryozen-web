import { A2A_CORS, handleA2aPost } from "@/lib/a2a";

// The A2A agent (lib/a2a.ts): JSON-RPC, stateless, read-only.
export const dynamic = "force-dynamic";

export function POST(request: Request) {
  return handleA2aPost(request);
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: A2A_CORS });
}
