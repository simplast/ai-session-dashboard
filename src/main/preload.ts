import { contextBridge, ipcRenderer } from "electron";

// IPC channel strings are inlined here because the preload script
// runs in Electron's sandbox and cannot require() relative modules.

contextBridge.exposeInMainWorld("dashboard", {
  getSessions: () => ipcRenderer.invoke("dashboard:get-sessions"),
  getUsage: (days?: number) => ipcRenderer.invoke("dashboard:get-usage", days),
  getStatus: () => ipcRenderer.invoke("dashboard:get-status"),

  jumpToSession: (projectName: string) =>
    ipcRenderer.invoke("dashboard:jump-to-session", projectName),

  installHooks: () => ipcRenderer.invoke("hooks:install"),
  uninstallHooks: () => ipcRenderer.invoke("hooks:uninstall"),
  getHooksStatus: () => ipcRenderer.invoke("hooks:status"),

  onSessionUpdated: (callback: (event: unknown, data: unknown) => void) => {
    ipcRenderer.on("dashboard:session-updated", callback);
  },
  onUsageUpdated: (callback: (event: unknown, data: unknown) => void) => {
    ipcRenderer.on("dashboard:usage-updated", callback);
  },
});
