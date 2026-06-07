import { useEffect, useState, useCallback } from 'react';
import type { Session, DailyUsage } from '../shared/types';
import Header from './components/Header';
import SessionList from './components/SessionList';
import UsageSummary from './components/UsageSummary';
import Footer from './components/Footer';

const POLL_INTERVAL_MS = 3000;

/** Safe accessor — returns undefined if preload hasn't loaded yet */
const api = () => window.dashboard;

function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [usage, setUsage] = useState<DailyUsage[]>([]);
  const [hooksInstalled, setHooksInstalled] = useState(false);
  const [ready, setReady] = useState(false);

  const refreshData = useCallback(async () => {
    const d = api();
    if (!d) return;
    try {
      const [sessionData, usageData, hooksStatus] = await Promise.all([
        d.getSessions(),
        d.getUsage(7),
        d.getHooksStatus(),
      ]);
      setSessions(sessionData);
      setUsage(usageData);
      setHooksInstalled(hooksStatus);
    } catch (err) {
      console.error('Failed to refresh dashboard data:', err);
    }
  }, []);

  useEffect(() => {
    const d = api();
    if (!d) {
      // Preload not available yet — poll until it appears
      const waitForApi = setInterval(() => {
        if (api()) {
          clearInterval(waitForApi);
          setReady(true);
        }
      }, 200);
      return () => clearInterval(waitForApi);
    }

    setReady(true);
    refreshData();

    const intervalId = setInterval(refreshData, POLL_INTERVAL_MS);

    d.onSessionUpdated(() => { refreshData(); });
    d.onUsageUpdated(() => { refreshData(); });

    return () => { clearInterval(intervalId); };
  }, [refreshData]);

  // Fetch data once ready flag flips
  useEffect(() => {
    if (ready) refreshData();
  }, [ready, refreshData]);

  const handleJump = useCallback(async (projectName: string) => {
    const d = api();
    if (!d) return;
    try {
      await d.jumpToSession(projectName);
    } catch (err) {
      console.error('Failed to jump to session:', err);
    }
  }, []);

  const todayStr = new Date().toISOString().slice(0, 10);
  const todayTokens = usage
    .filter((u) => u.date === todayStr)
    .reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0);

  if (!ready) {
    return (
      <div className="flex items-center justify-center h-screen bg-gray-900 text-gray-400 text-sm">
        Loading…
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen bg-gray-900 text-white overflow-hidden">
      <Header sessionCount={sessions.length} todayTokens={todayTokens} />
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2">
        <SessionList sessions={sessions} onJump={handleJump} />
        <UsageSummary usage={usage} />
      </div>
      <Footer
        hooksInstalled={hooksInstalled}
        onHooksChange={() => refreshData()}
      />
    </div>
  );
}

export default App;
