/**
 * The cryozen.ai A2A agent (https://a2a-protocol.org): an agent other agents
 * can message to find and read CryoZen's documentation. It is not a language
 * model: it answers from the same search, page reader and download list the
 * MCP server offers (lib/mcp.ts), so what it says is what the site says.
 *
 * JSON-RPC over HTTP at /a2a, statelessly: every SendMessage is answered with
 * a Message, never a Task, so no task outlives its request and the task
 * methods report TaskNotFound. It speaks protocol 1.0 (SendMessage, ROLE_*
 * enums, kind-less parts) and 0.3 (message/send, kind-tagged parts), picking
 * by method name, since 0.3 clients send no A2A-Version header.
 *
 * A caller may present a bearer token from cryozen.ai's OAuth server
 * (lib/oauth.ts) or none; every skill works without one.
 */
import { randomUUID } from "node:crypto";
import { A2A_PATH, abs } from "@/lib/agents";
import { downloads, fetchPage, pagePathFromId, searchSite, ToolInputError } from "@/lib/mcp";
import { authenticate, RESOURCES } from "@/lib/oauth";
import { site } from "@/lib/site";

/** The agent's own version. Bump it when a skill is added, removed or changes behavior. */
export const A2A_AGENT_VERSION = "1.0.0";
const SUPPORTED_VERSIONS = ["1.0", "0.3"];

/* -------------------------------- the card ------------------------------- */

const skills = [
  {
    id: "search-docs",
    name: "Search the CryoZen docs",
    description: "Send a question or keywords; get the best-matching CryoZen documentation and product pages, with links and excerpts.",
    tags: ["search", "documentation"],
    examples: ["How do I run CryoZen behind a reverse proxy?", "API token scopes"],
  },
  {
    id: "read-page",
    name: "Read a CryoZen page",
    description: "Send a page path or URL on cryozen.ai, such as /docs/reference/api; get the whole page as Markdown.",
    tags: ["documentation", "markdown"],
    examples: ["/docs/operations/deployment", "https://cryozen.ai/pricing"],
  },
  {
    id: "get-downloads",
    name: "Get CryoZen downloads",
    description: "Send \"downloads\"; get the newest release's download links, requirements and install steps for every platform.",
    tags: ["install", "download"],
    examples: ["downloads"],
  },
];

/**
 * The Agent Card, in the 1.0 shape (supportedInterfaces), plus the 0.3 fields
 * (url, preferredTransport, protocolVersion) so 0.3 clients can read it too.
 */
export function agentCard() {
  const url = abs(A2A_PATH);
  return {
    name: `${site.name} docs agent`,
    description: `Finds and reads ${site.name}'s documentation and product pages, and gives download links. It answers from the website's own search and pages, not from a language model. ${site.name} is a self-hosted AI workspace.`,
    version: A2A_AGENT_VERSION,
    supportedInterfaces: SUPPORTED_VERSIONS.map((protocolVersion) => ({ url, protocolBinding: "JSONRPC", protocolVersion })),
    provider: { organization: site.name, url: site.url },
    documentationUrl: abs("/.well-known/agent-skills/cryozen-website/SKILL.md"),
    iconUrl: abs("/icon.svg"),
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/markdown", "application/json"],
    skills: skills.map((s) => ({ ...s, inputModes: ["text/plain"], outputModes: ["text/markdown", "application/json"] })),
    // A2A 0.3 fields.
    url,
    preferredTransport: "JSONRPC",
    protocolVersion: "0.3.0",
  };
}

/* ------------------------------- the agent ------------------------------- */

interface Reply {
  text: string;
  data: Record<string, unknown>;
}

/** What the agent says to one message's text: read a page, list downloads, or search. */
export function answer(text: string): Reply {
  const query = text.trim();
  if (query === "") return { text: "Send a question, a cryozen.ai page path such as /docs/reference/api, or \"downloads\".", data: {} };
  if (/^(get\s+)?downloads?$/i.test(query)) {
    const d = downloads();
    const lines = d.platforms.map((p) => `- **${p.name}**: ${p.download ?? p.steps.join("; ")}`);
    return { text: [`# ${site.name} downloads`, "", ...lines, "", d.note, `Install guide: ${d.installGuide}`].join("\n"), data: d };
  }
  const looksLikePage = /^(\/|https?:\/\/(www\.)?cryozen\.ai(\/|$))/i.test(query) && !/\s/.test(query);
  if (looksLikePage && pagePathFromId(query) !== null) {
    try {
      const page = fetchPage(query);
      return { text: page.text, data: { id: page.id, title: page.title, url: page.url } };
    } catch (error) {
      if (!(error instanceof ToolInputError)) throw error;
      return { text: error.message, data: {} };
    }
  }
  try {
    const results = searchSite(query, 5);
    if (results.length === 0) return { text: `Nothing on ${site.domain} matches "${query}". Try other words, or send "downloads".`, data: { results } };
    const lines = results.map((r, i) => `${i + 1}. [${r.title}](${r.url}): ${r.snippet}`);
    return {
      text: [`# Results for "${query}"`, "", ...lines, "", "Send a result's path to read the whole page."].join("\n"),
      data: { results },
    };
  } catch (error) {
    if (!(error instanceof ToolInputError)) throw error;
    return { text: error.message, data: {} };
  }
}

/* ------------------------------ JSON-RPC ------------------------------ */

type Json = Record<string, unknown>;

class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

const TASK_NOT_FOUND = -32001;
const PUSH_NOT_SUPPORTED = -32003;
const UNSUPPORTED_OPERATION = -32004;
const CONTENT_TYPE_NOT_SUPPORTED = -32005;
const VERSION_NOT_SUPPORTED = -32009;

/** The text of a message's parts, in either version's shape; other parts are refused. */
function messageText(params: unknown): { text: string; contextId?: string; taskId?: string } {
  const message = (params as Json | undefined)?.message as Json | undefined;
  if (!message || !Array.isArray(message.parts)) throw new RpcError(-32602, "params.message with parts is required.");
  const texts: string[] = [];
  for (const part of message.parts as Json[]) {
    if (typeof part?.text === "string") texts.push(part.text);
    else if (part?.kind === "data" || part?.data !== undefined) {
      const data = (part.data ?? {}) as Json;
      if (typeof data.query === "string") texts.push(data.query);
      else throw new RpcError(CONTENT_TYPE_NOT_SUPPORTED, "Send text, or a data part with a \"query\" string.");
    } else throw new RpcError(CONTENT_TYPE_NOT_SUPPORTED, "Only text parts are supported.");
  }
  return {
    text: texts.join("\n"),
    contextId: typeof message.contextId === "string" ? message.contextId : undefined,
    taskId: typeof message.taskId === "string" ? message.taskId : undefined,
  };
}

function reply(version: "1.0" | "0.3", input: ReturnType<typeof messageText>) {
  if (input.taskId) throw new RpcError(TASK_NOT_FOUND, "This agent keeps no tasks; send a new message without taskId.");
  const { text, data } = answer(input.text);
  const contextId = input.contextId ?? randomUUID();
  const messageId = randomUUID();
  if (version === "1.0") {
    return { message: { messageId, contextId, role: "ROLE_AGENT", parts: [{ text, mediaType: "text/markdown" }, { data, mediaType: "application/json" }] } };
  }
  return { kind: "message", messageId, contextId, role: "agent", parts: [{ kind: "text", text }, { kind: "data", data }] };
}

const METHODS: Record<string, (params: unknown) => unknown> = {
  // 1.0
  SendMessage: (p) => reply("1.0", messageText(p)),
  SendStreamingMessage: () => { throw new RpcError(UNSUPPORTED_OPERATION, "Streaming is not supported."); },
  GetTask: () => { throw new RpcError(TASK_NOT_FOUND, "This agent keeps no tasks."); },
  ListTasks: () => ({ tasks: [], nextPageToken: "", pageSize: 0, totalSize: 0 }),
  CancelTask: () => { throw new RpcError(TASK_NOT_FOUND, "This agent keeps no tasks."); },
  SubscribeToTask: () => { throw new RpcError(UNSUPPORTED_OPERATION, "Streaming is not supported."); },
  GetExtendedAgentCard: () => { throw new RpcError(UNSUPPORTED_OPERATION, "There is no extended agent card."); },
  CreateTaskPushNotificationConfig: () => { throw new RpcError(PUSH_NOT_SUPPORTED, "Push notifications are not supported."); },
  GetTaskPushNotificationConfig: () => { throw new RpcError(PUSH_NOT_SUPPORTED, "Push notifications are not supported."); },
  ListTaskPushNotificationConfigs: () => { throw new RpcError(PUSH_NOT_SUPPORTED, "Push notifications are not supported."); },
  DeleteTaskPushNotificationConfig: () => { throw new RpcError(PUSH_NOT_SUPPORTED, "Push notifications are not supported."); },
  // 0.3
  "message/send": (p) => reply("0.3", messageText(p)),
  "message/stream": () => { throw new RpcError(UNSUPPORTED_OPERATION, "Streaming is not supported."); },
  "tasks/get": () => { throw new RpcError(TASK_NOT_FOUND, "This agent keeps no tasks."); },
  "tasks/cancel": () => { throw new RpcError(TASK_NOT_FOUND, "This agent keeps no tasks."); },
  "tasks/resubscribe": () => { throw new RpcError(UNSUPPORTED_OPERATION, "Streaming is not supported."); },
  "tasks/pushNotificationConfig/set": () => { throw new RpcError(PUSH_NOT_SUPPORTED, "Push notifications are not supported."); },
  "tasks/pushNotificationConfig/get": () => { throw new RpcError(PUSH_NOT_SUPPORTED, "Push notifications are not supported."); },
  "agent/getAuthenticatedExtendedCard": () => { throw new RpcError(UNSUPPORTED_OPERATION, "There is no extended agent card."); },
};

export const A2A_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, A2A-Version, A2A-Extensions",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

const rpcResponse = (body: Json, status = 200) =>
  Response.json(body, { status, headers: { ...A2A_CORS, "Cache-Control": "no-store" } });

function handleOne(message: unknown): Json {
  const req = message as Json;
  const id = req && (typeof req.id === "string" || typeof req.id === "number") ? req.id : null;
  if (!req || req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid JSON-RPC request." } };
  }
  const method = Object.hasOwn(METHODS, req.method) ? METHODS[req.method] : undefined;
  if (!method) return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  try {
    return { jsonrpc: "2.0", id, result: method(req.params) };
  } catch (error) {
    if (error instanceof RpcError) return { jsonrpc: "2.0", id, error: { code: error.code, message: error.message } };
    throw error;
  }
}

export async function handleA2aPost(request: Request): Promise<Response> {
  const caller = await authenticate(request, RESOURCES[2]);
  if (caller instanceof Response) return caller;
  const version = request.headers.get("a2a-version") ?? new URL(request.url).searchParams.get("A2A-Version");
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return rpcResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } });
  }
  if (version && !SUPPORTED_VERSIONS.includes(version.split(".").slice(0, 2).join("."))) {
    const id = (body as Json | null)?.id ?? null;
    return rpcResponse({ jsonrpc: "2.0", id, error: { code: VERSION_NOT_SUPPORTED, message: `Supported A2A versions: ${SUPPORTED_VERSIONS.join(", ")}.` } });
  }
  return rpcResponse(handleOne(body));
}

