interface HeaderProps {
  sessionCount: number;
  todayTokens: number;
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

export default function Header({ sessionCount, todayTokens }: HeaderProps) {
  return (
    <header className="px-3 py-2.5 border-b border-gray-700 shrink-0">
      <h1 className="text-sm font-semibold text-white">
        AI Session Dashboard
      </h1>
      <p className="text-xs text-gray-400 mt-0.5">
        {sessionCount} active session{sessionCount !== 1 ? 's' : ''}
        {' \u00B7 '}
        {formatTokenCount(todayTokens)} tokens today
      </p>
    </header>
  );
}
