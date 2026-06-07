import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const CLAUDE_SETTINGS = path.join(CLAUDE_DIR, "settings.json");
const DASHBOARD_DIR = path.join(os.homedir(), ".ai-dashboard");
const HOOKS_DIR = path.join(DASHBOARD_DIR, "hooks");
const BACKUP_PATH = path.join(HOOKS_DIR, "settings.json.backup");
const BRIDGE_PATH = path.join(HOOKS_DIR, "bridge.js");

/** Marker substring used to identify our hook entries during uninstall. */
const HOOK_MARKER = "ai-dashboard/hooks/bridge";

/** Claude Code hook event names that we register. */
const CLAUDE_HOOK_EVENTS = [
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "Notification",
  "SessionStart",
  "UserPromptSubmit",
] as const;

/** Map from Claude Code event names to our internal event type strings. */
const EVENT_TYPE_MAP: Record<string, string> = {
  PreToolUse: "pre_tool_use",
  PostToolUse: "post_tool_use",
  Stop: "stop",
  Notification: "notification",
  SessionStart: "session_start",
  UserPromptSubmit: "user_prompt",
};

/**
 * The bridge script source, generated as a string template and deployed
 * to ~/.ai-dashboard/hooks/bridge.js. We embed the port directly.
 */
function generateBridgeScript(port: number): string {
  return `#!/usr/bin/env node
"use strict";
const http = require("http");
const fs = require("fs");

const PORT = ${port};
const HOST = "127.0.0.1";

// Parse command line args
const args = process.argv.slice(2);
let eventType = "";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--event" && args[i + 1]) {
    eventType = args[++i];
  }
}

if (!eventType) {
  process.exit(0);
}

// Read all stdin
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  try {
    const payload = JSON.parse(input || "{}");
    const event = {
      type: eventType,
      sessionId: payload.session_id || "",
      timestamp: Date.now(),
      source: "claude",
      cwd: payload.cwd || "",
    };

    // Copy type-specific fields
    if (eventType === "user_prompt" && payload.prompt) event.prompt = payload.prompt;
    if ((eventType === "pre_tool_use" || eventType === "post_tool_use") && payload.tool_name) event.tool = payload.tool_name;
    if (eventType === "stop") {
      if (payload.message) event.message = payload.message;
      if (payload.usage) {
        event.usage = {
          inputTokens: payload.usage.input_tokens || payload.usage.inputTokens || 0,
          outputTokens: payload.usage.output_tokens || payload.usage.outputTokens || 0,
          model: payload.usage.model || payload.model || "unknown",
        };
      }
    }
    if (eventType === "notification") {
      event.title = payload.title || "Claude Code";
      event.message = payload.message || "";
    }

    const body = JSON.stringify(event);
    const req = http.request({
      hostname: HOST,
      port: PORT,
      path: "/api/event",
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      timeout: 2000,
    });
    req.on("error", () => { process.exit(0); });
    req.on("timeout", () => { req.destroy(); process.exit(0); });
    req.write(body);
    req.end();
  } catch (e) {
    process.exit(0);
  }
});
`;
}

interface SettingsJson {
  hooks?: Record<string, Array<{ hooks: Array<{ type: string; command: string; timeout: number }> }>>;
  [key: string]: unknown;
}

export class HookInstaller {
  /**
   * Generate the hook configuration object for Claude Code settings.json.
   */
  getHookConfig(port: number): Record<string, Array<{ hooks: Array<{ type: string; command: string; timeout: number }> }>> {
    const config: Record<string, Array<{ hooks: Array<{ type: string; command: string; timeout: number }> }>> = {};

    for (const claudeEvent of CLAUDE_HOOK_EVENTS) {
      const eventType = EVENT_TYPE_MAP[claudeEvent];
      const command = `node ${BRIDGE_PATH} --event ${eventType} --port ${port}`;
      config[claudeEvent] = [
        {
          hooks: [
            {
              type: "command",
              command,
              timeout: 5,
            },
          ],
        },
      ];
    }

    return config;
  }

  /**
   * Install hooks into Claude Code's settings.json.
   *
   * 1. Verify ~/.claude/ exists
   * 2. Read settings.json (create empty {} if missing)
   * 3. Backup original settings
   * 4. Deploy bridge script
   * 5. Inject hook entries
   * 6. Write modified settings
   */
  async installHooks(port: number): Promise<void> {
    // 1. Check ~/.claude/ exists
    try {
      await fs.access(CLAUDE_DIR);
    } catch {
      throw new Error(
        `Claude Code directory not found at ${CLAUDE_DIR}. Please install Claude Code first.`
      );
    }

    // 2. Read settings.json
    let settings: SettingsJson;
    try {
      const raw = await fs.readFile(CLAUDE_SETTINGS, "utf-8");
      settings = JSON.parse(raw);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        settings = {};
      } else {
        throw err;
      }
    }

    // 3. Backup original
    await fs.mkdir(HOOKS_DIR, { recursive: true });
    await fs.writeFile(
      BACKUP_PATH,
      JSON.stringify(settings, null, 2),
      "utf-8"
    );

    // 4. Deploy bridge script
    const bridgeSource = generateBridgeScript(port);
    await fs.writeFile(BRIDGE_PATH, bridgeSource, { mode: 0o755 });

    // 5. Inject hook entries into settings
    const hookConfig = this.getHookConfig(port);
    if (!settings.hooks) {
      settings.hooks = {};
    }
    for (const [event, entries] of Object.entries(hookConfig)) {
      // Remove any pre-existing entries from us (contain our bridge path)
      const existing = settings.hooks[event] || [];
      const filtered = existing.filter((entry) => {
        if (!entry.hooks || !Array.isArray(entry.hooks)) return true;
        return !entry.hooks.some((h) => h.command && h.command.includes(HOOK_MARKER));
      });
      settings.hooks[event] = [...filtered, ...entries];
    }

    // 6. Write modified settings
    await fs.writeFile(CLAUDE_SETTINGS, JSON.stringify(settings, null, 2), "utf-8");

    // 7. Update config to mark hooksInstalled = true
    await this.updateDashboardConfig(true);
  }

  /**
   * Uninstall hooks from Claude Code's settings.json.
   *
   * 1. Try to restore from backup
   * 2. If no backup, surgically remove entries containing our bridge path
   * 3. Clean up bridge.js
   * 4. Update config to mark hooksInstalled = false
   */
  async uninstallHooks(): Promise<void> {
    let restored = false;

    // 1. Try restoring from backup
    try {
      const backup = await fs.readFile(BACKUP_PATH, "utf-8");
      await fs.writeFile(CLAUDE_SETTINGS, backup, "utf-8");
      restored = true;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
      }
    }

    // 2. If no backup, surgically remove our entries
    if (!restored) {
      try {
        const raw = await fs.readFile(CLAUDE_SETTINGS, "utf-8");
        const settings: SettingsJson = JSON.parse(raw);

        if (settings.hooks) {
          for (const event of Object.keys(settings.hooks)) {
            const entries = settings.hooks[event] || [];
            settings.hooks[event] = entries.filter((entry) => {
              if (!entry.hooks || !Array.isArray(entry.hooks)) return true;
              // Keep the entry only if NONE of its hooks reference our bridge
              const hasOurs = entry.hooks.some(
                (h) => h.command && h.command.includes(HOOK_MARKER)
              );
              return !hasOurs;
            });
            // Clean up empty arrays
            if (settings.hooks[event].length === 0) {
              delete settings.hooks[event];
            }
          }
          // Clean up empty hooks object
          if (Object.keys(settings.hooks).length === 0) {
            delete settings.hooks;
          }
        }

        await fs.writeFile(
          CLAUDE_SETTINGS,
          JSON.stringify(settings, null, 2),
          "utf-8"
        );
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
          throw err;
        }
        // settings.json doesn't exist — nothing to clean
      }
    }

    // 3. Clean up bridge.js and backup
    try {
      await fs.unlink(BRIDGE_PATH);
    } catch {
      // Ignore if it doesn't exist
    }
    try {
      await fs.unlink(BACKUP_PATH);
    } catch {
      // Ignore if it doesn't exist
    }

    // 4. Update config
    await this.updateDashboardConfig(false);
  }

  /**
   * Check whether Claude Code is installed on this machine.
   */
  async claudeCodeDetected(): Promise<boolean> {
    try {
      await fs.access(CLAUDE_DIR);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Check whether hooks are currently installed.
   * Returns true if bridge.js exists AND settings.json contains our hook entries.
   */
  async isInstalled(): Promise<boolean> {
    // Check bridge.js exists
    try {
      await fs.access(BRIDGE_PATH);
    } catch {
      return false;
    }

    // Check settings.json has our hooks
    try {
      const raw = await fs.readFile(CLAUDE_SETTINGS, "utf-8");
      const settings: SettingsJson = JSON.parse(raw);

      if (!settings.hooks) return false;

      // Check at least one of our expected events has a hook pointing to our bridge
      for (const event of CLAUDE_HOOK_EVENTS) {
        const entries = settings.hooks[event] || [];
        for (const entry of entries) {
          if (!entry.hooks || !Array.isArray(entry.hooks)) continue;
          for (const h of entry.hooks) {
            if (h.command && h.command.includes(HOOK_MARKER)) {
              return true;
            }
          }
        }
      }
    } catch {
      return false;
    }

    return false;
  }

  /**
   * Update the dashboard config file to reflect hook installation status.
   */
  private async updateDashboardConfig(installed: boolean): Promise<void> {
    const configPath = path.join(DASHBOARD_DIR, "config.json");
    let config: Record<string, unknown> = {};

    try {
      const raw = await fs.readFile(configPath, "utf-8");
      config = JSON.parse(raw);
    } catch {
      // Config doesn't exist yet — start fresh
    }

    config.hooksInstalled = installed;

    await fs.mkdir(DASHBOARD_DIR, { recursive: true });
    await fs.writeFile(configPath, JSON.stringify(config, null, 2), "utf-8");
  }
}
