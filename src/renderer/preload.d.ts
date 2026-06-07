import type { Session, DailyUsage } from "../shared/types";

export interface DashboardAPI {
  getSessions(): Promise<Session[]>;
  getUsage(days?: number): Promise<DailyUsage[]>;
  getStatus(): Promise<{
    serverRunning: boolean;
    hooksInstalled: boolean;
    activeSessions: number;
  }>;
  jumpToSession(projectName: string): Promise<void>;
  installHooks(): Promise<void>;
  uninstallHooks(): Promise<void>;
  getHooksStatus(): Promise<boolean>;
  onSessionUpdated(
    callback: (event: unknown, data: Session[]) => void
  ): void;
  onUsageUpdated(
    callback: (event: unknown, data: DailyUsage[]) => void
  ): void;
}

declare global {
  interface Window {
    dashboard: DashboardAPI;
  }
}
