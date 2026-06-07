import type { Session } from '../../shared/types';
import SessionCard from './SessionCard';

interface SessionListProps {
  sessions: Session[];
  onJump: (projectName: string) => void;
}

export default function SessionList({ sessions, onJump }: SessionListProps) {
  if (sessions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 px-4 text-center">
        <div className="text-gray-500 text-xs leading-relaxed">
          No active sessions. Start a Claude Code session to see it here.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-0">
      {sessions.map((session) => (
        <SessionCard
          key={session.id}
          session={session}
          onJump={() => onJump(session.projectName)}
        />
      ))}
    </div>
  );
}
