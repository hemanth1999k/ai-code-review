'use client';

import { useEffect, useState } from 'react';

/** Light or dark, remembered in this browser. Without a choice the system setting applies. */
export function ThemeButton() {
  const [dark, setDark] = useState<boolean | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem('acr-theme');
    } catch {}
    if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
    setDark(root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  }, []);

  const toggle = () => {
    const next = !dark;
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try {
      localStorage.setItem('acr-theme', next ? 'dark' : 'light');
    } catch {}
    setDark(next);
  };

  return (
    <button type="button" onClick={toggle} aria-label="Switch theme" title="Switch theme" className="w-8 h-8 rounded-lg border border-line grid place-items-center text-ink-2 hover:text-ink hover:border-line-strong cursor-pointer">
      {dark ? (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      )}
    </button>
  );
}
