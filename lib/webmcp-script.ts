/**
 * WebMCP (https://webmachinelearning.github.io/webmcp/): the script every page
 * loads to offer the site's tools to an AI agent working in the browser tab.
 *
 * It is a deferred classic script (app/layout.tsx), not React: deferred
 * scripts run once the document is parsed and before DOMContentLoaded, so the
 * tools exist before hydration and before anything an agent's browser waits
 * on, and the file is cached across pages. A browser without the API stops at
 * the first check.
 *
 * The four site tools (lib/site-tools.ts) call the MCP server at /mcp, so the
 * browser and remote agents get the same answers from the same code; open_page
 * runs here, because only this tab can navigate itself.
 */
import { MCP_PATH } from "@/lib/agents";
import { openPageTool, siteTools } from "@/lib/site-tools";

export const WEBMCP_SCRIPT_PATH = "/webmcp.js";

/** JSON safe to embed in a script: no `<` that could close or open a tag. */
const embed = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

export function webMcpScript(): string {
  return `// WebMCP tools for this site. Source: lib/webmcp-script.ts
(function () {
  "use strict";
  var context = document.modelContext || navigator.modelContext;
  if (!context || typeof context.registerTool !== "function") return;
  var siteTools = ${embed(siteTools)};
  var openPage = ${embed(openPageTool)};
  var nextId = 0;

  function callTool(name, input) {
    return fetch(${embed(MCP_PATH)}, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method: "tools/call", params: { name: name, arguments: input || {} } })
    }).then(function (response) {
      return response.json().then(function (message) {
        if (message.error) throw new Error(message.error.message);
        var result = message.result;
        if (!response.ok || !result) throw new Error("The site's MCP server answered " + response.status + ".");
        var text = (result.content || []).map(function (c) { return c.text || ""; }).join("\\n");
        if (result.isError) throw new Error(text);
        return result.structuredContent !== undefined ? result.structuredContent : text;
      });
    });
  }

  function register(tool) {
    try {
      var pending = context.registerTool(tool);
      if (pending && typeof pending.catch === "function") {
        pending.catch(function (error) { console.warn("WebMCP: could not register " + tool.name, error); });
      }
    } catch (error) {
      console.warn("WebMCP: could not register " + tool.name, error);
    }
  }

  siteTools.forEach(function (tool) {
    register(Object.assign({}, tool, {
      annotations: { readOnlyHint: true },
      execute: function (input) { return callTool(tool.name, input); }
    }));
  });

  register(Object.assign({}, openPage, {
    annotations: { readOnlyHint: false },
    execute: function (input) {
      var path = input && input.path;
      if (typeof path !== "string" || path.charAt(0) !== "/" || path.charAt(1) === "/" || path.charAt(1) === "\\\\") {
        return Promise.reject(new Error('"path" must be a path on this site, starting with a single /.'));
      }
      var url = new URL(path, location.origin);
      location.assign(url.href);
      return Promise.resolve({ opened: url.href });
    }
  }));
})();
`;
}
