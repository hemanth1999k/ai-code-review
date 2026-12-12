'use client';

import { useEffect, useState } from 'react';

import { errorText, getJson, postJson } from '@/lib/client';

import { Notice, Switch } from './ui';

interface Repo {
  host: string;
  hostLabel: string;
  owner: string;
  repo: string;
  name: string;
  url: string;
  on: boolean;
  canSwitchOn: boolean;
  error: string | null;
}

const key = (r: Pick<Repo, 'host' | 'owner' | 'repo'>) => `${r.host}:${r.owner}/${r.repo}`;

/**
 * One row per repository in REVIEW_REPOS, each with a switch. The switch asks
 * the server to install or remove this app's webhook; the row then shows what
 * the code host says, never what the browser assumed.
 */
export function RepoSwitches({ onChange }: { onChange?: (repos: { on: number; total: number }) => void }) {
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getJson<{ repos: Repo[] }>('/api/repos').then(
      (d) => {
        if (!live) return;
        setRepos(d.repos);
        onChange?.({ on: d.repos.filter((r) => r.on).length, total: d.repos.length });
      },
      (e: unknown) => {
        if (live) setError(errorText(e, 'Could not load the repositories.'));
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = async (repo: Repo) => {
    setBusy(key(repo));
    setError(null);
    try {
      const d = await postJson<Repo>('/api/repos', { host: repo.host, owner: repo.owner, repo: repo.repo, on: !repo.on });
      setRepos((list) => {
        const next = (list ?? []).map((x) => (key(x) === key(repo) ? d : x));
        onChange?.({ on: next.filter((r) => r.on).length, total: next.length });
        return next;
      });
    } catch (e) {
      setError(errorText(e, 'That did not save.'));
    } finally {
      setBusy(null);
    }
  };

  if (!repos && !error) return <p className="text-sm text-ink-3">Checking the code hosts…</p>;
  const locked = (repos ?? []).some((r) => !r.canSwitchOn);

  return (
    <div className="grid gap-4">
      {error && <Notice tone="bad">{error}</Notice>}

      {repos && repos.length === 0 && (
        <p className="text-sm text-ink-2">
          No repositories are listed yet. Add them in Settings, for example <code className="text-ink">github:acme/web</code>.
        </p>
      )}

      {repos && repos.length > 0 && (
        <ul className="border border-line rounded-xl bg-bg divide-y divide-line">
          {repos.map((repo) => {
            const id = key(repo);
            const blocked = !!repo.error || (!repo.on && !repo.canSwitchOn);
            return (
              <li key={id} className="flex items-center justify-between gap-6 px-4 py-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink truncate">{repo.name}</p>
                  <p className="mt-0.5 text-xs text-ink-3 font-mono truncate">{repo.hostLabel}</p>
                  {repo.error && <p className="mt-1 text-xs text-critical">{repo.error}</p>}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className={`text-xs w-8 text-right ${repo.on ? 'text-good' : 'text-ink-3'}`}>{repo.on ? 'On' : 'Off'}</span>
                  <Switch on={repo.on} disabled={blocked || busy === id} onClick={() => toggle(repo)} label={`AI code review for ${repo.name}`} />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {repos && repos.length > 0 && locked && (
        <p className="text-xs text-ink-3 leading-relaxed">
          Switching on needs a public https address for the code host to call. Set the deployed address and webhook secret in Settings, then come back.
        </p>
      )}
    </div>
  );
}
