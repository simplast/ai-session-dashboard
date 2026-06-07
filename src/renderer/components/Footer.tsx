import { useState } from 'react';

interface FooterProps {
  hooksInstalled: boolean;
  onHooksChange: () => void;
}

export default function Footer({ hooksInstalled, onHooksChange }: FooterProps) {
  const [loading, setLoading] = useState(false);

  const handleToggle = async () => {
    if (!window.dashboard) return;
    setLoading(true);
    try {
      if (hooksInstalled) {
        await window.dashboard.uninstallHooks();
      } else {
        await window.dashboard.installHooks();
      }
      onHooksChange();
    } catch (err) {
      console.error('Failed to toggle hooks:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <footer className="shrink-0 border-t border-gray-700 px-3 py-2 flex items-center justify-between">
      <div className="flex items-center gap-1.5">
        <span
          className={`inline-block w-1.5 h-1.5 rounded-full ${
            hooksInstalled ? 'bg-green-500' : 'bg-gray-500'
          }`}
        />
        <span className="text-xs text-gray-400">
          Hooks {hooksInstalled ? 'installed' : 'not installed'}
        </span>
      </div>

      <button
        onClick={handleToggle}
        disabled={loading}
        className="text-xs px-2.5 py-1 rounded bg-gray-700 text-gray-200 hover:bg-gray-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors leading-none"
      >
        {loading
          ? '...'
          : hooksInstalled
            ? 'Uninstall Hooks'
            : 'Install Hooks'}
      </button>
    </footer>
  );
}
