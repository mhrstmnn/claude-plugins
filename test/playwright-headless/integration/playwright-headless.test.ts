// Starts the MCP server the plugin's mcpServers entry names, with its arguments, the way Claude Code
// does, and reviews a page served locally. Needs the browser installed, as the plugin's
// README says.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { isJsonObject } from "../../../plugins/vue-lsp/server/messages.ts";
import { McpClient } from "../../mcp-client.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");

const page = `<!doctype html>
<html lang="en">
  <head><title>Greeting</title></head>
  <body>
    <button type="button" onclick="document.querySelector('output').textContent = 'Hello, Claude'">
      Greet
    </button>
    <output></output>
    <script>console.error("greeting failed to preload");</script>
  </body>
</html>
`;

interface ServerConfig {
  readonly command: string;
  readonly args: string[];
}

/** Reads the server's command and arguments, with ${CLAUDE_PLUGIN_DATA} filled in as Claude Code does. */
function readServerConfig(pluginData: string): ServerConfig {
  const manifestPath = path.join(
    repositoryRoot,
    "plugins",
    "playwright-headless",
    ".claude-plugin",
    "plugin.json",
  );
  const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const servers = isJsonObject(manifest) ? manifest["mcpServers"] : undefined;
  const server = isJsonObject(servers) ? servers["playwright"] : undefined;
  if (!isJsonObject(server) || typeof server["command"] !== "string") {
    throw new Error("plugin.json has no playwright server with a command");
  }
  const args = Array.isArray(server["args"]) ? server["args"].map(String) : [];
  return {
    command: server["command"],
    args: args.map((argument) => argument.replaceAll("${CLAUDE_PLUGIN_DATA}", pluginData)),
  };
}

/** Returns the ref of the snapshot line that names the element, such as e3. */
function refOf(snapshot: string, element: RegExp): string {
  const line = snapshot.split("\n").find((candidate) => element.test(candidate));
  const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
  if (ref === undefined) throw new Error(`no ${String(element)} in the snapshot:\n${snapshot}`);
  return ref;
}

let workspace: string;
let pluginData: string;
let httpServer: Server;
let pageUrl: string;
let client: McpClient;

beforeAll(async () => {
  workspace = mkdtempSync(path.join(tmpdir(), "playwright-headless-workspace-"));
  pluginData = mkdtempSync(path.join(tmpdir(), "playwright-headless-data-"));
  httpServer = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise<void>((resolve) => {
    httpServer.listen(0, "127.0.0.1", resolve);
  });
  const address = httpServer.address();
  if (address === null || typeof address === "string") throw new Error("no TCP address");
  pageUrl = `http://127.0.0.1:${String(address.port)}/`;

  const config = readServerConfig(pluginData);
  client = new McpClient(config.command, config.args, { cwd: workspace, env: process.env });
  await client.initialize();
});

afterAll(async () => {
  await client.stop();
  httpServer.close();
  rmSync(workspace, { recursive: true, force: true });
  rmSync(pluginData, { recursive: true, force: true });
});

describe("the Playwright MCP server", () => {
  test("offers the tools a page review needs", async () => {
    expect(await client.toolNames()).toEqual(
      expect.arrayContaining([
        "browser_navigate",
        "browser_snapshot",
        "browser_click",
        "browser_take_screenshot",
        "browser_console_messages",
      ]),
    );
  });

  test("opens a page", async () => {
    const result = await client.callTool("browser_navigate", { url: pageUrl });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Page Title: Greeting");
  });

  test("clicks a button it finds in the accessibility snapshot", async () => {
    const before = await client.callTool("browser_snapshot");
    const button = refOf(before.text, /button "Greet"/);
    expect(
      (await client.callTool("browser_click", { element: "Greet", target: button })).isError,
    ).toBe(false);
    const after = await client.callTool("browser_snapshot");
    expect(after.text).toContain("Hello, Claude");
  });

  test("reports the page's console errors", async () => {
    const result = await client.callTool("browser_console_messages", { level: "error" });
    expect(result.text).toContain("greeting failed to preload");
  });

  test("returns a screenshot and saves it in the plugin's data, not the project", async () => {
    const result = await client.callTool("browser_take_screenshot");
    expect(result.imageTypes).toEqual(["image/png"]);
    const outputFiles = readdirSync(path.join(pluginData, "output"));
    expect(outputFiles.some((file) => file.endsWith(".png"))).toBe(true);
    expect(readdirSync(workspace)).toEqual([]);
  });
});
