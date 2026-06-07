import type { Session } from '../../shared/types';

interface SessionCardProps {
  session: Session;
  onJump: () => void;
}

const STATUS_DOT_COLORS: Record<string, string> = {
  active: 'bg-green-500',
  idle: 'bg-yellow-500',
  waiting_approval: 'bg-orange-500',
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  idle: 'Idle',
  waiting_approval: 'Waiting',
};

const SOURCE_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
};

function relativeTime(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const diffSec = Math.floor(diffMs / 1000);

  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;

  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + '\u2026';
}

export default function SessionCard({ session, onJump }: SessionCardProps) {
  const dotColor = STATUS_DOT_COLORS[session.status] ?? 'bg-gray-500';
  const statusLabel = STATUS_LABELS[session.status] ?? session.status;
  const sourceLabel = SOURCE_LABELS[session.source] ?? session.source;

  const activityLine = session.lastTool
    ? `Last: ${session.lastTool}`
    : session.lastPrompt
      ? truncate(session.lastPrompt, 40)
      : null;

  return (
    <div className="bg-gray-800 rounded-lg p-3 mb-2 hover:bg-gray-750 transition-colors group">
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1 min-w-0">
          {/* Top row: status dot + project name + source badge */}
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-block w-2 h-2 rounded-full shrink-0 ${dotColor}`}
              aria-label={statusLabel}
            />
            <span className="text-sm font-semibold text-white truncate">
              {session.projectName}
            </span>
            <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-gray-700 text-gray-300 leading-none">
              {sourceLabel}
            </span>
          </div>

          {/* Second row: status + relative time */}
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-xs text-gray-400">{statusLabel}</span>
            <span className="text-gray-600 text-xs">{'\u00B7'}</span>
            <span className="text-xs text-gray-400">
              {relativeTime(session.lastActivityAt)}
            </span>
          </div>

          {/* Third row: last activity */}
          {activityLine && (
            <p className="text-xs text-gray-500 mt-1 truncate">
              {activityLine}
            </p>
          )}
        </div>

        {/* Jump button */}
        <button
          onClick={onJump}
          className="shrink-0 text-xs px-2.5 py-1 rounded bg-gray-700 text-gray-200 hover:bg-blue-600 hover:text-white transition-colors leading-none"
          title="Jump to terminal tab"
        >
          Jump {'\u2192'}
        </button>
      </div>
    </div>
  );
}
