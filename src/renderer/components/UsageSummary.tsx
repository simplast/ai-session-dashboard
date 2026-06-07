import type { DailyUsage } from '../../shared/types';

interface UsageSummaryProps {
  usage: DailyUsage[];
}

function formatTokenCount(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1)}k`;
  }
  return String(count);
}

export default function UsageSummary({ usage }: UsageSummaryProps) {
  if (usage.length === 0) {
    return (
      <div className="mt-2">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
          Today's Usage
        </h2>
        <p className="text-xs text-gray-500 text-center py-3">
          No usage data yet
        </p>
      </div>
    );
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const today = usage
    .filter((u) => u.date === todayStr)
    .reduce(
      (acc, u) => ({
        inputTokens: acc.inputTokens + u.inputTokens,
        outputTokens: acc.outputTokens + u.outputTokens,
      }),
      { inputTokens: 0, outputTokens: 0 }
    );
  const total = today.inputTokens + today.outputTokens;

  // Compute bar proportions (minimum 2% so the segment is always visible)
  const inputPct = total > 0
    ? Math.max(2, Math.round((today.inputTokens / total) * 100))
    : 50;
  const outputPct = 100 - inputPct;

  return (
    <div className="mt-2">
      <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-2">
        Today's Usage
      </h2>

      <div className="bg-gray-800 rounded-lg p-3">
        {/* Total */}
        <div className="text-lg font-bold text-white leading-none mb-2">
          {formatTokenCount(total)}{' '}
          <span className="text-xs font-normal text-gray-400">tokens</span>
        </div>

        {/* Bar */}
        <div className="flex h-2 rounded-full overflow-hidden mb-2">
          <div
            className="bg-blue-500 transition-all"
            style={{ width: `${inputPct}%` }}
          />
          <div
            className="bg-green-500 transition-all"
            style={{ width: `${outputPct}%` }}
          />
        </div>

        {/* Legend */}
        <div className="flex items-center justify-between text-xs">
          <div className="flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-full bg-blue-500" />
            <span className="text-gray-400">
              Input: {formatTokenCount(today.inputTokens)}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-full bg-green-500" />
            <span className="text-gray-400">
              Output: {formatTokenCount(today.outputTokens)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
