#!/usr/bin/env node
/**
 * Reference source for the Claude Code hook bridge.
 *
 * This file is not compiled or deployed directly. The runtime bridge script is
 * generated from the template in src/main/hook-installer.ts and written to
 * ~/.ai-dashboard/hooks/bridge.js during hook installation. Keep the parsing
 * logic here in sync with generateBridgeScript() when changing hook payloads.
 */
"use strict";

const http = require("node:http");

const args = process.argv.slice(2);
let eventType = "";
let port = 4920;

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--event" && args[i + 1]) eventType = args[++i];
  else if (args[i] === "--port" && args[i + 1]) port = parseInt(args[++i], 10);
}

if (!eventType) process.exit(0);

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => { input += chunk; });
process.stdin.on("end", () => {
  try {
    const payload = JSON.parse(input || "{}");

    const event: Record<string, unknown> = {
      type: eventType,
      sessionId: payload.session_id || "",
      timestamp: Date.now(),
      source: "claude",
      cwd: payload.cwd || "",
    };

    // Copy type-specific fields from Claude Code's payload
    if (eventType === "user_prompt" && payload.prompt) {
      event.prompt = payload.prompt;
    }
    if ((eventType === "pre_tool_use" || eventType === "post_tool_use") && payload.tool_name) {
      event.tool = payload.tool_name;
    }
    if (eventType === "stop") {
      if (payload.message) event.message = payload.message;
      if (payload.usage) {
        event.usage = {
          inputTokens: payload.usage.input_tokens || payload.usage.inputTokens || 0,
          outputTokens: payload.usage.output_tokens || payload.usage.outputTokens || 0,
          model: payload.usage.model || "unknown",
        };
      }
    }
    if (eventType === "notification") {
      event.title = payload.title || "Claude Code";
      event.message = payload.message || "";
    }

    const body = JSON.stringify(event);
    const req = http.request({
      hostname: "127.0.0.1",
      port,
      path: "/api/event",
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      timeout: 2000,
    });

    req.on("error", () => { process.exit(0); });
    req.on("timeout", () => { req.destroy(); process.exit(0); });
    req.write(body);
    req.end();
  } catch (_e) {
    process.exit(0);
  }
});
