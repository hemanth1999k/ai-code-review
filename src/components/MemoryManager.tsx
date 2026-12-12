'use client';

import { useCallback, useEffect, useState } from 'react';

import { errorText, getJson, postJson } from '@/lib/client';

import { Button, Notice, Pill, Select, Switch, Textarea } from './ui';

interface Note {
  id: number;
  repo: string;
  kind: 'convention' | 'trusted_helper' | 'rule';
  text: string;
  source: 'manual' | 'auto';
  enabled: boolean;
}

interface Dismissal {
  id: number;
  repo: string;
  file: string;
  category: string | null;
  title: string | null;
  reason: string;
  pr: number | null;
}

interface Data {
  enabled: boolean;
  memory: Note[];
  dismissals: Dismissal[];
  repos: string[];
}

const KINDS: { v: Note['kind']; label: string }[] = [
  { v: 'convention', label: 'Convention' },
  { v: 'trusted_helper', label: 'Trusted helper' },
  { v: 'rule', label: 'Rule' },
];

async function send(url: string, method: 'PATCH' | 'DELETE', body?: unknown) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `The server answered ${r.status}.`);
}

/** Add, approve, switch off and remove the notes reviewers are given; forget dismissals. */
export function MemoryManager() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [repo, setRepo] = useState('');
  const [kind, setKind] = useState<Note['kind']>('convention');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await getJson<Data>('/api/memory');
      setData(d);
      setRepo((r) => r || d.repos[0] || '');
    } catch (err) {
      setError(errorText(err, 'Could not load the memory.'));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(errorText(err, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return error ? <Notice tone="bad">{error}</Notice> : <p className="text-sm text-ink-3">Loading…</p>;
  if (!data.enabled) return <Notice>Memory needs a database. Set DATABASE_URL to any Postgres to keep it.</Notice>;

  const proposed = data.memory.filter((n) => n.source === 'auto' && !n.enabled);
  const notes = data.memory.filter((n) => !(n.source === 'auto' && !n.enabled));

  return (
    <div className="grid gap-10 max-w-[860px]">
      {error && <Notice tone="bad">{error}</Notice>}

      <form
        className="grid gap-3 bg-surface border border-line rounded-[14px] p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || !repo) return;
          act(async () => {
            await postJson('/api/memory', { repo, kind, text });
            setText('');
          });
        }}>
        <h2 className="text-sm font-medium text-ink">Add a note</h2>
        <div className="flex flex-wrap gap-3">
          <Select value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Repository">
            {data.repos.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <Select value={kind} onChange={(e) => setKind(e.target.value as Note['kind'])} aria-label="Kind">
            {KINDS.map((k) => (
              <option key={k.v} value={k.v}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={600} placeholder="e.g. All /api/admin routes are protected by middleware.ts; do not report missing auth checks inside them." />
        <div>
          <Button type="submit" disabled={busy || !text.trim() || !repo}>
            Save note
          </Button>
        </div>
      </form>

      {proposed.length > 0 && (
        <div className="grid gap-3">
          <h2 className="text-sm font-medium text-ink">Proposed from repeated dismissals</h2>
          {proposed.map((n) => (
            <div key={n.id} className="border border-line rounded-xl px-4 py-3 grid gap-2 bg-bg">
              <p className="text-xs text-ink-3 font-mono">{n.repo}</p>
              <p className="text-[14px] text-ink">{n.text}</p>
              <div className="flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => act(() => send(`/api/memory/${n.id}`, 'PATCH', { enabled: true }))}>
                  Approve
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => send(`/api/memory/${n.id}`, 'DELETE'))}>
                  Discard
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid gap-3">
        <h2 className="text-sm font-medium text-ink">Notes ({notes.length})</h2>
        {notes.length === 0 && <p className="text-sm text-ink-2">No notes yet.</p>}
        {notes.map((n) => (
          <div key={n.id} className="border border-line rounded-xl px-4 py-3 flex items-start gap-4 bg-bg">
            <Switch on={n.enabled} disabled={busy} label={n.enabled ? 'Switch off' : 'Switch on'} onClick={() => act(() => send(`/api/memory/${n.id}`, 'PATCH', { enabled: !n.enabled }))} />
            <div className="grid gap-1 min-w-0 flex-1">
              <p className="text-xs text-ink-3 flex flex-wrap gap-2 items-center">
                <span className="font-mono">{n.repo}</span>
                <Pill>{KINDS.find((k) => k.v === n.kind)?.label ?? n.kind}</Pill>
                {n.source === 'auto' && <Pill tone="accent">learned</Pill>}
              </p>
              <p className="text-[14px] text-ink break-words">{n.text}</p>
            </div>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => send(`/api/memory/${n.id}`, 'DELETE'))}>
              Remove
            </Button>
          </div>
        ))}
      </div>

      <div className="grid gap-3">
        <h2 className="text-sm font-medium text-ink">Dismissed findings ({data.dismissals.length})</h2>
        <p className="text-xs text-ink-3">These are not raised again in the same file. Forget one to let it come back.</p>
        {data.dismissals.map((d) => (
          <div key={d.id} className="border border-line rounded-xl px-4 py-3 flex items-start gap-4 bg-bg">
            <div className="grid gap-1 min-w-0 flex-1">
              <p className="text-xs text-ink-3 font-mono break-all">
                {d.repo} · {d.file}
                {d.pr ? ` · #${d.pr}` : ''}
              </p>
              <p className="text-[14px] text-ink">
                {d.title ?? 'A finding'} <span className="text-ink-3">({d.category ?? 'any area'})</span>
              </p>
              <p className="text-[13px] text-ink-2">“{d.reason}”</p>
            </div>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => send(`/api/dismissals/${d.id}`, 'DELETE'))}>
              Forget
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
