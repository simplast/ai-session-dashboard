import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { DailyUsage, HookEvent, StopEvent } from "../shared/types";

const USAGE_DIR = path.join(os.homedir(), ".ai-dashboard", "usage");
const USAGE_FILE = path.join(USAGE_DIR, "usage.json");

export class UsageTracker {
  /** Map keyed by "${date}:${model}" for O(1) accumulation lookups. */
  private usageMap = new Map<string, DailyUsage>();

  /**
   * Load persisted usage data from disk on startup.
   * Silently starts with empty data if the file does not exist.
   */
  async load(): Promise<void> {
    try {
      const raw = await fs.readFile(USAGE_FILE, "utf-8");
      const records: DailyUsage[] = JSON.parse(raw);
      for (const record of records) {
        const key = `${record.date}:${record.model}`;
        this.usageMap.set(key, { ...record });
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        // Log unexpected errors but don't crash — start fresh
        console.error("[UsageTracker] Failed to load usage data:", err);
      }
    }
  }

  /**
   * Persist current usage data to disk.
   */
  private async save(): Promise<void> {
    await fs.mkdir(USAGE_DIR, { recursive: true });
    const records = Array.from(this.usageMap.values());
    await fs.writeFile(USAGE_FILE, JSON.stringify(records, null, 2), "utf-8");
  }

  /**
   * Format today's date as "YYYY-MM-DD".
   */
  private static todayStr(): string {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  /**
   * Record an incoming hook event. Only StopEvents with a `usage` field
   * contribute to token accumulation.
   */
  async recordEvent(event: HookEvent): Promise<void> {
    if (event.type !== "stop") return;

    const stopEvent = event as StopEvent;
    if (!stopEvent.usage) return;

    const { inputTokens, outputTokens, model } = stopEvent.usage;
    const date = UsageTracker.todayStr();
    const key = `${date}:${model}`;

    let daily = this.usageMap.get(key);
    if (!daily) {
      daily = {
        date,
        model,
        inputTokens: 0,
        outputTokens: 0,
        sessionCount: 0,
      };
      this.usageMap.set(key, daily);
    }

    daily.inputTokens += inputTokens;
    daily.outputTokens += outputTokens;
    daily.sessionCount += 1;

    await this.save();
  }

  /**
   * Return usage records, optionally filtered to the last `days` days.
   */
  getUsage(days?: number): DailyUsage[] {
    const all = Array.from(this.usageMap.values());

    if (days == null || days <= 0) {
      return all.sort((a, b) => a.date.localeCompare(b.date));
    }

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    return all
      .filter((r) => r.date >= cutoffStr)
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  /**
   * Shortcut: return today's usage records across all models.
   */
  getTodayUsage(): DailyUsage[] {
    const today = UsageTracker.todayStr();
    return Array.from(this.usageMap.values()).filter((r) => r.date === today);
  }
}
