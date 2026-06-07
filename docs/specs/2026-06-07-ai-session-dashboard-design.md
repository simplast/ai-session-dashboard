# AI Session Dashboard — Design Spec

Date: 2026-06-07
Status: Draft

## Overview

A macOS menu bar application that monitors AI coding tool sessions (starting with Claude Code), providing real-time session visibility, API usage tracking, system notifications, and terminal tab jumping. Inspired by Vibe Island but built from scratch with clean architecture.

## Goals

- Monitor Claude Code sessions in real-time (session lifecycle, tool usage, prompts)
- Track API token consumption with daily/weekly trends
- Send macOS notifications when tasks complete or need approval
- Jump to the correct terminal tab when clicking a notification
- Run as a lightweight Electron menu bar app (no main window, tray only)

## Non-Goals (MVP)

- Support for Codex, Cursor, or other AI tools (deferred to v2)
- SSH remote session monitoring
- Permission proxy (approve/deny from notification)
- Sound effects or custom sound packs
- VS Code extension for terminal focus

## Architecture

Single-process Electron application with an embedded Express HTTP server.

```
┌─────────────────────────────────────────────┐
│  Hook Layer (Shell scripts)                  │
│  Injected into ~/.claude/settings.json       │
│  Fires on Claude Code events                 │
│  POSTs JSON to http://127.0.0.1:PORT         │
└─────────────────────┬───────────────────────┘
                      │ HTTP POST /api/event
                      ▼
┌─────────────────────────────────────────────┐
│  Server Layer (Electron main process)        │
│  • Express HTTP server (127.0.0.1)           │
│  • SessionManager — tracks active sessions   │
│  • UsageTracker — accumulates token counts   │
│  • HookInstaller — installs/removes hooks    │
│  • JSONL file storage (~/.ai-dashboard/)     │
└─────────────────────┬───────────────────────┘
                      │ Electron IPC
                      ▼
┌─────────────────────────────────────────────┐
│  UI Layer (Electron renderer process)        │
│  • Tray icon with status indicator           │
│  • Popover panel (session list + usage)      │
│  • Native macOS notifications                │
│  • Terminal jump via AppleScript             │
└─────────────────────────────────────────────┘
```

### Why Single Process

For a single-user dev tool, the overhead of managing a separate sidecar process (lifecycle, crash recovery, port conflicts) is not justified. If the Electron app crashes, the hook scripts will simply get connection errors and the user will restart the app. Migration to a sidecar architecture later is straightforward — the Express server code can be extracted as-is.

## Data Directory

All persistent data lives in `~/.ai-dashboard/`:

```
~/.ai-dashboard/
├── config.json           # User preferences (port, notification settings)
├── sessions/
│   └── YYYY-MM-DD.jsonl  # Event log, one JSON object per line
├── usage/
│   └── usage.json        # Aggregated token usage by date and model
└── hooks/
    └── bridge.js         # The bridge script deployed to ~/.claude/hooks/
```

## Hook System (Claude Code)

### How Claude Code Hooks Work

Claude Code supports a `hooks` field in `~/.claude/settings.json` that maps event names to shell commands. When an event fires, Claude Code invokes the command with event data on stdin as JSON.

### Hook Installation

The HookInstaller:

1. Scans `~/.claude/` to confirm Claude Code is installed
2. Reads existing `~/.claude/settings.json` (if any)
3. Backs up the original to `~/.ai-dashboard/hooks/settings.json.backup`
4. Injects hook entries under a managed fence comment block
5. Writes the modified settings back

The injected hooks point to `~/.ai-dashboard/hooks/bridge.js`, a Node.js script that:
- Reads JSON from stdin (the event payload from Claude Code)
- Normalizes it into our unified event format
- POSTs it to `http://127.0.0.1:{PORT}/api/event`
- Exits immediately (stateless, fire-and-forget)

The bridge script discovers the server port by reading `~/.ai-dashboard/config.json`. If the server is unreachable, the bridge silently exits with code 0 (non-blocking — Claude Code must not be slowed down by hook failures).

### Hook Events from Claude Code

| Claude Code Event | Our Event Type   | Data Captured                          |
|-------------------|------------------|----------------------------------------|
| SessionStart      | session_start    | session_id, cwd                        |
| UserPromptSubmit  | user_prompt      | session_id, prompt text, cwd           |
| PreToolUse        | pre_tool_use     | session_id, tool_name, cwd             |
| PostToolUse       | post_tool_use    | session_id, tool_name, cwd             |
| Stop              | stop             | session_id, last_message, token usage  |
| Notification      | notification     | session_id, title, message             |

### Hook Uninstallation

The HookInstaller restores `~/.claude/settings.json` from the backup file, removing all injected entries. The injected hooks use Claude Code's native hook format (an array of command objects per event type). We wrap our entries in a clearly marked object to distinguish them from user-added hooks:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node ~/.ai-dashboard/hooks/bridge.js --event pre_tool_use",
            "timeout": 5
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node ~/.ai-dashboard/hooks/bridge.js --event post_tool_use",
            "timeout": 5
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node ~/.ai-dashboard/hooks/bridge.js --event stop",
            "timeout": 5
          }
        ]
      }
    ]
  }
}
```

On uninstall, we merge-remove only the entries whose `command` contains `ai-dashboard/hooks/bridge.js`, preserving any hooks the user added manually.

## Event Protocol

All events share a common envelope:

```typescript
interface EventEnvelope {
  type: string;
  sessionId: string;
  timestamp: number;       // Unix ms
  source: "claude";        // extensible for future tools
  cwd?: string;
}

interface SessionStartEvent extends EventEnvelope {
  type: "session_start";
  cwd: string;
}

interface SessionEndEvent extends EventEnvelope {
  type: "session_end";
}

interface UserPromptEvent extends EventEnvelope {
  type: "user_prompt";
  prompt: string;
  cwd: string;
}

interface ToolUseEvent extends EventEnvelope {
  type: "pre_tool_use" | "post_tool_use";
  tool: string;
  cwd: string;
}

interface StopEvent extends EventEnvelope {
  type: "stop";
  message?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    model: string;
  };
}

interface NotificationEvent extends EventEnvelope {
  type: "notification";
  title: string;
  message: string;
}

type HookEvent =
  | SessionStartEvent
  | SessionEndEvent
  | UserPromptEvent
  | ToolUseEvent
  | StopEvent
  | NotificationEvent;
```

## Server (Express in Main Process)

### Endpoints

```
POST /api/event         — Receive hook events from bridge scripts
GET  /api/sessions      — List active sessions (for renderer)
GET  /api/usage         — Get usage statistics (for renderer)
GET  /api/health        — Health check (for bridge scripts to verify server is up)
```

### SessionManager

Maintains an in-memory map of active sessions:

```typescript
interface Session {
  id: string;
  source: "claude";
  cwd: string;
  projectName: string;     // derived from cwd basename
  status: "active" | "idle" | "waiting_approval";
  startedAt: number;
  lastActivityAt: number;
  lastPrompt?: string;
  lastTool?: string;
  recentEvents: HookEvent[];  // last 20 events for display
}
```

Sessions are marked "idle" after 5 minutes of inactivity and removed from the active list after 30 minutes.

All events are appended to `~/.ai-dashboard/sessions/YYYY-MM-DD.jsonl` for historical queries.

### UsageTracker

Accumulates token usage from `stop` events:

```typescript
interface DailyUsage {
  date: string;           // "2026-06-07"
  model: string;          // "claude-sonnet-4-20250514"
  inputTokens: number;
  outputTokens: number;
  sessionCount: number;
}
```

Persisted to `~/.ai-dashboard/usage/usage.json` as an array of DailyUsage records. Updated on every `stop` event that includes usage data.

## Menu Bar UI

### Tray Icon

Three visual states:
- **Idle** (default icon): No active sessions
- **Active** (icon with green dot): One or more sessions running
- **Alert** (icon with orange dot): A session needs attention (notification or permission request)

### Popover Panel

Click the tray icon to open a popover (~360x480px):

```
┌─────────────────────────────────┐
│  📊 AI Session Dashboard        │
│  Active: 2 sessions · 12.4k tok │
├─────────────────────────────────┤
│  🟢 my-project                  │
│  Claude Sonnet · 3 min ago      │
│  Last: Edit src/utils.ts       │
│                      [Jump →]   │
├─────────────────────────────────┤
│  🟡 api-server                  │
│  Claude Sonnet · idle · 8m ago  │
│  Last: Bash npm test            │
│                      [Jump →]   │
├─────────────────────────────────┤
│  📈 Today's Usage               │
│  Input: 8.2k  Output: 4.1k     │
│  ████████░░░░░ 12.3k tokens    │
├─────────────────────────────────┤
│  ⚙️ Settings    🗑 Uninstall    │
└─────────────────────────────────┘
```

**Session card** shows: project name (cwd basename), status indicator, time since last activity, last tool used, and a "Jump" button.

**Usage section** shows: today's aggregate token count with input/output split and a simple bar visualization.

**Settings** opens a separate small window with: port configuration, notification preferences, hook install/uninstall toggle.

### Renderer Implementation

React with Tailwind CSS, bundled by Vite. Communicates with the main process via Electron IPC (contextBridge + preload script). No direct access to Node.js APIs from the renderer.

## Notifications

Uses Electron's `Notification` API (maps to macOS `UNUserNotificationCenter`):

- **Task Complete**: On `stop` event — "Claude finished in {project}. [Jump]"
- **Session Idle Timeout**: If a session goes idle for 10+ minutes — "{project} has been idle for 10 minutes"
- **Cooldown**: Same session cannot trigger more than one notification per 5 seconds

Clicking a notification triggers the terminal jump action.

## Terminal Jump

Implemented via AppleScript executed through Electron's `child_process.exec`:

```applescript
-- For Terminal.app
tell application "Terminal"
  activate
  repeat with w in windows
    repeat with t in tabs of w
      if name of t contains "{projectName}" then
        set selected tab of w to t
        set index of w to 1
        return
      end if
    end repeat
  end repeat
end tell
```

Falls back to iTerm2 if Terminal.app match fails:

```applescript
-- For iTerm2
tell application "iTerm2"
  activate
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if name of s contains "{projectName}" then
          select t
          select s
          set index of w to 1
          return
        end if
      end repeat
    end repeat
  end repeat
end tell
```

## Tech Stack

| Layer         | Technology                              |
|---------------|----------------------------------------|
| Runtime       | Electron 33+                            |
| Main process  | TypeScript, Express 5, tsx (dev)       |
| Renderer      | React 18, Tailwind CSS 4, Vite 6       |
| Build         | electron-builder                        |
| Storage       | JSONL files, JSON config                |
| Hook scripts  | Node.js (system node or bundled)        |
| Terminal jump | AppleScript via child_process.exec      |

## Security Considerations

- HTTP server binds to `127.0.0.1` only — not accessible from the network
- Hook scripts are written to `~/.ai-dashboard/hooks/` and symlinked/copied to `~/.claude/hooks/`
- No keychain access, no credential reading
- No remote code download or execution
- No telemetry or analytics sent to external services
- All data stays local in `~/.ai-dashboard/`

## Future Expansion (v2)

- Codex and Cursor hook support (different config formats, same event protocol)
- Permission proxy (approve/deny tool use from notification)
- Sound notifications
- VS Code / Cursor extension for precise terminal tab jumping
- SSH remote session monitoring
- Docker container bridge
- Historical session search and replay
