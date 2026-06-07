import {
  app,
  Tray,
  BrowserWindow,
  ipcMain,
  Notification,
  nativeImage,
} from "electron";
import path from "path";
import fs from "fs";
import {
  IPC_CHANNELS,
  DEFAULT_CONFIG,
  type AppConfig,
  type HookEvent,
} from "../shared/types";
import { DashboardServer } from "./server";
import { SessionManager } from "./session-manager";
import { UsageTracker } from "./usage-tracker";
import { HookInstaller } from "./hook-installer";
import { jumpToTerminal } from "./terminal-jump";

// ─── Constants ────────────────────────────────────────────────────

const isDev = !app.isPackaged;
const CONFIG_DIR = path.join(app.getPath("home"), ".ai-dashboard");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");
const NOTIFICATION_COOLDOWN_MS = 5000;

// ─── State ────────────────────────────────────────────────────────

let tray: Tray | null = null;
let mainWindow: BrowserWindow | null = null;
let server: DashboardServer | null = null;
let sessionManager: SessionManager;
let usageTracker: UsageTracker;
let hookInstaller: HookInstaller;
let config: AppConfig;
const notificationCooldowns = new Map<string, number>();
const idleNotificationsSent = new Set<string>();
let idleNotificationTimer: ReturnType<typeof setInterval> | null = null;

// ─── Config Management ────────────────────────────────────────────

function ensureConfigDir(): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
}

function loadConfig(): AppConfig {
  ensureConfigDir();
  try {
    const raw = fs.readFileSync(CONFIG_FILE, "utf-8");
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    saveConfig(DEFAULT_CONFIG);
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfig(cfg: AppConfig): void {
  ensureConfigDir();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), "utf-8");
}

// ─── Tray Icon ────────────────────────────────────────────────────

/**
 * Creates a simple 16x16 template icon for the menu bar.
 * Draws a filled rounded-rectangle that macOS will render
 * as a template image (auto-tinting for light/dark menu bar).
 */
type TrayState = "idle" | "active" | "alert";

function createTrayIcon(state: TrayState = "idle"): Electron.NativeImage {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  const color = state === "alert"
    ? { r: 245, g: 158, b: 11 }
    : state === "active"
      ? { r: 34, g: 197, b: 94 }
      : { r: 0, g: 0, b: 0 };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4;
      const cx = x - 7.5;
      const cy = y - 7.5;
      const dist = Math.sqrt(cx * cx + cy * cy);

      if (dist < 6) {
        buf[offset] = color.r;
        buf[offset + 1] = color.g;
        buf[offset + 2] = color.b;
        buf[offset + 3] = 220;
      } else if (dist < 7) {
        buf[offset] = color.r;
        buf[offset + 1] = color.g;
        buf[offset + 2] = color.b;
        buf[offset + 3] = Math.round(220 * (7 - dist));
      } else {
        buf[offset] = 0;
        buf[offset + 1] = 0;
        buf[offset + 2] = 0;
        buf[offset + 3] = 0;
      }
    }
  }

  const icon = nativeImage.createFromBuffer(buf, {
    width: size,
    height: size,
  });
  icon.setTemplateImage(state === "idle");
  return icon;
}

function updateTrayIcon(): void {
  if (!tray || !sessionManager) return;

  const sessions = sessionManager.getActiveSessions();
  const state: TrayState = sessions.some((s) => s.status === "waiting_approval")
    ? "alert"
    : sessions.length > 0
      ? "active"
      : "idle";

  tray.setImage(createTrayIcon(state));
}

// ─── Window Management ────────────────────────────────────────────

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 360,
    height: 480,
    show: false,
    frame: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // Try Vite dev server first; if it's not running, fall back to built files
  const devUrl = "http://localhost:5173";
  const builtHtml = path.join(__dirname, "..", "renderer", "index.html");

  if (isDev) {
    win.loadURL(devUrl).catch(() => {
      console.log("[Window] Vite dev server not running, loading built files");
      win.loadFile(builtHtml);
    });
  } else {
    win.loadFile(builtHtml);
  }

  // Show window once content is ready (first launch)
  win.once("ready-to-show", () => {
    win.show();
  });

  // Hide the popover when it loses focus
  win.on("blur", () => {
    win.hide();
  });

  return win;
}

function positionWindowBelowTray(): void {
  if (!tray || !mainWindow) return;

  const trayBounds = tray.getBounds();
  const windowBounds = mainWindow.getBounds();

  // Position horizontally centered on the tray icon,
  // vertically just below the menu bar (tray bottom edge).
  const x = Math.round(
    trayBounds.x + trayBounds.width / 2 - windowBounds.width / 2
  );
  const y = Math.round(trayBounds.y + trayBounds.height);

  mainWindow.setPosition(x, y, false);
}

function toggleWindow(): void {
  if (!mainWindow) return;

  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    positionWindowBelowTray();
    mainWindow.show();
    mainWindow.focus();
  }
}

// ─── IPC Handlers ─────────────────────────────────────────────────

function setupIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.GET_SESSIONS, () => {
    return sessionManager.getActiveSessions();
  });

  ipcMain.handle(IPC_CHANNELS.GET_USAGE, (_event, days?: number) => {
    return usageTracker.getUsage(days ?? 7);
  });

  ipcMain.handle(IPC_CHANNELS.GET_STATUS, () => {
    return {
      serverRunning: server !== null,
      hooksInstalled: config.hooksInstalled,
      activeSessions: sessionManager.getActiveSessions().length,
    };
  });

  ipcMain.handle(IPC_CHANNELS.JUMP_TO_SESSION, (_event, projectName: string) => {
    return jumpToTerminal(projectName);
  });

  ipcMain.handle(IPC_CHANNELS.INSTALL_HOOKS, async () => {
    await hookInstaller.installHooks(config.port);
    config.hooksInstalled = true;
    saveConfig(config);
  });

  ipcMain.handle(IPC_CHANNELS.UNINSTALL_HOOKS, async () => {
    await hookInstaller.uninstallHooks();
    config.hooksInstalled = false;
    saveConfig(config);
  });

  ipcMain.handle(IPC_CHANNELS.HOOKS_STATUS, () => {
    return hookInstaller.isInstalled();
  });
}

// ─── Notifications ────────────────────────────────────────────────

function shouldNotify(sessionId: string): boolean {
  const now = Date.now();
  const lastTime = notificationCooldowns.get(sessionId);
  if (lastTime !== undefined && now - lastTime < NOTIFICATION_COOLDOWN_MS) {
    return false;
  }
  notificationCooldowns.set(sessionId, now);
  return true;
}

function showNotification(
  title: string,
  body: string,
  projectName: string
): void {
  const notification = new Notification({ title, body, silent: false });
  notification.on("click", () => {
    jumpToTerminal(projectName);
  });
  notification.show();
}

function handleServerEvent(event: HookEvent): void {
  updateTrayIcon();

  // Forward session and usage updates to the renderer
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(
      IPC_CHANNELS.SESSION_UPDATED,
      sessionManager.getActiveSessions()
    );

    if (event.type === "stop") {
      mainWindow.webContents.send(
        IPC_CHANNELS.USAGE_UPDATED,
        usageTracker.getUsage(7)
      );
    }
  }

  // Show notifications for stop and notification events
  if (event.type === "stop" && config.notifications.taskComplete) {
    if (shouldNotify(event.sessionId)) {
      const session = sessionManager.getSession(event.sessionId);
      const projectName =
        session?.projectName ??
        (event.cwd ? path.basename(event.cwd) : "Unknown");
      showNotification(
        "Task Complete",
        `Task Complete \u2014 ${projectName}`,
        projectName
      );
    }
  } else if (event.type === "notification") {
    if (shouldNotify(event.sessionId)) {
      const projectName =
        sessionManager.getSession(event.sessionId)?.projectName ?? "Dashboard";
      showNotification(event.title, event.message, projectName);
    }
  }
}

function checkIdleNotifications(): void {
  if (!config.notifications.idleTimeout) return;

  const thresholdMs = config.notifications.idleTimeoutMinutes * 60 * 1000;
  const now = Date.now();

  for (const session of sessionManager.getActiveSessions()) {
    const idleForMs = now - session.lastActivityAt;
    if (idleForMs >= thresholdMs && !idleNotificationsSent.has(session.id)) {
      idleNotificationsSent.add(session.id);
      showNotification(
        "Session Idle",
        `${session.projectName} has been idle for ${config.notifications.idleTimeoutMinutes} minutes`,
        session.projectName
      );
    } else if (idleForMs < thresholdMs) {
      idleNotificationsSent.delete(session.id);
    }
  }
}

function startIdleNotificationTimer(): void {
  if (idleNotificationTimer) return;
  idleNotificationTimer = setInterval(checkIdleNotifications, 60 * 1000);
  if (idleNotificationTimer && typeof idleNotificationTimer === "object" && "unref" in idleNotificationTimer) {
    idleNotificationTimer.unref();
  }
}

function stopIdleNotificationTimer(): void {
  if (!idleNotificationTimer) return;
  clearInterval(idleNotificationTimer);
  idleNotificationTimer = null;
}

// ─── Initialization ───────────────────────────────────────────────

async function initialize(): Promise<void> {
  // Hide dock icon — this is a menu bar app
  app.dock.hide();

  // Load config
  config = loadConfig();

  // Create tray icon and attach click handler
  tray = new Tray(createTrayIcon());
  tray.setToolTip("AI Session Dashboard");
  tray.on("click", toggleWindow);

  // Create the popover window (hidden by default)
  mainWindow = createWindow();

  // Initialize backend services
  sessionManager = new SessionManager();
  sessionManager.start();
  usageTracker = new UsageTracker();
  await usageTracker.load();
  hookInstaller = new HookInstaller();
  startIdleNotificationTimer();

  // Start the Express HTTP server
  server = new DashboardServer(config.port, sessionManager, usageTracker);
  await server.start();

  // Register IPC handlers
  setupIpcHandlers();

  // Wire up server events to notifications and renderer forwarding
  server.on("event", handleServerEvent);

  // Auto-install hooks on first launch if Claude Code is detected
  if (!config.hooksInstalled) {
    const claudeDetected = await hookInstaller.claudeCodeDetected();
    if (claudeDetected) {
      try {
        await hookInstaller.installHooks(config.port);
        config.hooksInstalled = true;
        saveConfig(config);
        console.log("[Init] Claude Code detected — hooks installed automatically");

        // Notify the user
        const n = new Notification({
          title: "AI Session Dashboard",
          body: "Claude Code detected. Monitoring hooks have been installed. You can disable them anytime from the dashboard.",
          silent: false,
        });
        n.show();
      } catch (err) {
        console.error("[Init] Failed to auto-install hooks:", err);
      }
    }
  }
}

// ─── App Lifecycle ────────────────────────────────────────────────

app.whenReady().then(initialize);

// Tray apps should NOT quit when all windows are closed
app.on("window-all-closed", () => {
  // Intentionally empty — the app lives in the menu bar
});

app.on("before-quit", async () => {
  sessionManager?.stop();
  stopIdleNotificationTimer();
  if (server) {
    await server.stop();
  }
});
