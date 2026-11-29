// Just enough of a Model Context Protocol client (stdio transport) to drive a plugin's MCP server
// in tests: initialize, then call tools.

import { type ChildProcessByStdio, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

import { isJsonObject, type JsonObject } from "../plugins/vue-lsp/server/messages.ts";

export interface ToolResult {
  readonly isError: boolean;
  /** The text parts of the result, joined. */
  readonly text: string;
  /** The media types of the image parts, in order. */
  readonly imageTypes: string[];
}

type PendingRequest = {
  readonly resolve: (reply: JsonObject) => void;
  readonly reject: (error: Error) => void;
};

export class McpClient {
  readonly #process: ChildProcessByStdio<Writable, Readable, null>;
  readonly #pending = new Map<number, PendingRequest>();
  #nextId = 1;

  constructor(
    command: string,
    args: readonly string[],
    options: { cwd: string; env: NodeJS.ProcessEnv },
  ) {
    this.#process = spawn(command, args, { ...options, stdio: ["pipe", "pipe", "inherit"] });
    // The stdio transport sends one JSON-RPC message per line.
    createInterface({ input: this.#process.stdout }).on("line", (line) => {
      const message: unknown = JSON.parse(line);
      if (!isJsonObject(message) || typeof message["id"] !== "number") return;
      if (message["method"] !== undefined) {
        // The server's own requests, such as roots/list: this client offers no capabilities.
        this.#send({ id: message["id"], error: { code: -32601, message: "not supported" } });
        return;
      }
      this.#pending.get(message["id"])?.resolve(message);
      this.#pending.delete(message["id"]);
    });
    this.#process.once("exit", (code) => {
      for (const pending of this.#pending.values()) {
        pending.reject(new Error(`the server exited with ${String(code)}`));
      }
      this.#pending.clear();
    });
  }

  #send(message: JsonObject): void {
    this.#process.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  async request(method: string, params: JsonObject): Promise<JsonObject> {
    const id = this.#nextId++;
    const reply = await new Promise<JsonObject>((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#send({ id, method, params });
    });
    if (reply["error"] !== undefined)
      throw new Error(`${method} failed: ${JSON.stringify(reply["error"])}`);
    return isJsonObject(reply["result"]) ? reply["result"] : {};
  }

  async initialize(): Promise<void> {
    await this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "claude-plugins-test", version: "0.0.0" },
    });
    this.#send({ method: "notifications/initialized" });
  }

  async toolNames(): Promise<string[]> {
    const result = await this.request("tools/list", {});
    const tools = Array.isArray(result["tools"]) ? result["tools"] : [];
    return tools.flatMap((tool) =>
      isJsonObject(tool) && typeof tool["name"] === "string" ? [tool["name"]] : [],
    );
  }

  async callTool(name: string, toolArguments: JsonObject = {}): Promise<ToolResult> {
    const result = await this.request("tools/call", { name, arguments: toolArguments });
    const content = Array.isArray(result["content"]) ? result["content"].filter(isJsonObject) : [];
    return {
      isError: result["isError"] === true,
      text: content
        .flatMap((part) => (typeof part["text"] === "string" ? [part["text"]] : []))
        .join("\n"),
      imageTypes: content.flatMap((part) =>
        part["type"] === "image" && typeof part["mimeType"] === "string" ? [part["mimeType"]] : [],
      ),
    };
  }

  async stop(): Promise<void> {
    const exited = new Promise<void>((resolve) => {
      this.#process.once("exit", () => {
        resolve();
      });
    });
    // The stdio transport ends when its input closes.
    this.#process.stdin.end();
    const timer = setTimeout(() => {
      this.#process.kill();
    }, 10_000);
    await exited;
    clearTimeout(timer);
  }
}
