'use client';
import { useSyncExternalStore } from 'react';

type Theme = 'light' | 'dark' | 'system';

/** Inline script for <head>: applies the stored theme before first paint (no flash). */
export const themeInitScript = `(() => {try {var t = localStorage.getItem('theme') || 'system';
var d = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.classList.toggle('dark', d);} catch (e) {}})();`;

function apply(theme: Theme) {
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readTheme(): Theme {
  const stored = localStorage.getItem('theme');
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

export function ThemeToggle({ labels }: { labels: Record<Theme, string> & { title: string } }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => 'system' as Theme);

  function change(next: Theme) {
    localStorage.setItem('theme', next);
    apply(next);
    listeners.forEach((l) => l());
  }

  return (
    <label className="flex items-center gap-2 text-sm text-[var(--color-muted)]">
      <span>{labels.title}</span>
      <select
        className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1 text-[var(--color-text)]"
        value={theme}
        onChange={(e) => change(e.target.value as Theme)}
      >
        <option value="system">{labels.system}</option>
        <option value="light">{labels.light}</option>
        <option value="dark">{labels.dark}</option>
      </select>
    </label>
  );
}
