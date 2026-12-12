'use client';

import { useEffect, useState } from 'react';

import { errorText, getJson, postJson } from '@/lib/client';

import { ReviewResult, type ReviewOut } from './ReviewResult';
import { Button, Chip, Input, Notice, Spinner, Switch } from './ui';

interface ProviderOption {
  id: string;
  label: string;
  model: string;
}

interface RunInfo {
  providers?: ProviderOption[];
  background?: boolean;
  history?: boolean;
  verifier?: string | null;
}

interface Queued {
  queued: true;
  reviewId: number | null;
}

interface Polled {
  status: string;
  error?: string | null;
  result?: ReviewOut | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Paste a pull request link and choose the models. "Review and post" puts the
 * comments straight onto the pull request; "Preview" shows them here and
 * writes nothing to the code host. During setup the preview is the main
 * action, so the first review is safe. With a job queue the review runs in
 * the background and this page follows it.
 */
export function ReviewForm({ mode = 'normal', onResult }: { mode?: 'normal' | 'onboarding'; onResult?: (r: ReviewOut) => void }) {
  const [providers, setProviders] = useState<ProviderOption[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<'post' | 'preview' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReviewOut | null>(null);
  const [deep, setDeep] = useState(false);
  const [info, setInfo] = useState<RunInfo>({});
  const [progress, setProgress] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getJson<RunInfo>('/api/run').then(
      (d) => {
        if (!live) return;
        setInfo(d);
        setProviders(d.providers ?? []);
        setChosen(d.providers?.[0] ? [d.providers[0].id] : []);
      },
      () => {
        if (live) setProviders([]);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const run = async (post: boolean) => {
    if (busy || !url.trim() || chosen.length === 0) return;
    setBusy(post ? 'post' : 'preview');
    setError(null);
    setResult(null);
    setProgress(null);
    try {
      const d = await postJson<ReviewOut | Queued>('/api/run', { url: url.trim(), providers: chosen, post, deep });
      if ('queued' in d) {
        if (d.reviewId === null) {
          setProgress('Queued. The review runs in the background and will appear on the pull request.');
          return;
        }
        // Follow the background review until it is done, for up to 15 minutes.
        for (let i = 0; i < 180; i += 1) {
          await sleep(5000);
          const r = await getJson<Polled>(`/api/reviews/${d.reviewId}`);
          setProgress(r.status === 'queued' ? 'Queued…' : 'The review team is working…');
          if (r.status === 'failed') throw new Error(r.error ?? 'The review failed.');
          if (r.status === 'busy') throw new Error('That pull request is already being reviewed. Give it a minute.');
          if (r.status === 'stale') throw new Error('The pull request got new commits during the review. Nothing was posted. Run it again.');
          if ((r.status === 'posted' || r.status === 'previewed') && r.result) {
            const out = { ...r.result, posted: r.status === 'posted', postedInline: r.status === 'posted' ? r.result.inline.length : undefined };
            setResult(out);
            onResult?.(out);
            setProgress(null);
            return;
          }
        }
        setProgress('Still running. Check the History page or the pull request.');
        return;
      }
      setResult(d);
      onResult?.(d);
    } catch (err) {
      setError(errorText(err, 'The review failed.'));
      setProgress(null);
    } finally {
      setBusy(null);
    }
  };

  const noModels = providers !== null && providers.length === 0;
  const toggle = (id: string) => setChosen((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));
  const blocked = !!busy || noModels || !url.trim() || chosen.length === 0;
  const onboarding = mode === 'onboarding';

  return (
    <div className="grid gap-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(!onboarding);
        }}
        className="grid gap-5">
        <div className="grid gap-1.5">
          <label htmlFor="pr-url" className="text-[13px] font-medium text-ink">
            Pull request link
          </label>
          <Input
            id="pr-url"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            mono
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/acme/web/pull/123"
            className="h-12 text-sm"
          />
        </div>

        <fieldset className="grid gap-2">
          <legend className="text-[13px] font-medium text-ink mb-2">Models</legend>
          <div className="flex flex-wrap gap-2">
            {(providers ?? []).map((p) => (
              <Chip key={p.id} on={chosen.includes(p.id)} onClick={() => toggle(p.id)}>
                {p.label}
                <span className="font-mono text-xs opacity-60">{p.model}</span>
              </Chip>
            ))}
            {providers === null && <span className="text-sm text-ink-3">Checking models…</span>}
            {noModels && <span className="text-sm text-ink-2">No model has an API key set yet.</span>}
          </div>
          <p className="text-xs text-ink-3">
            {chosen.length > 1
              ? 'Each specialist agent runs on every chosen model. One combined review is posted, marking who found what.'
              : chosen.length === 0 && !noModels && providers !== null
                ? 'Choose at least one.'
                : providers && providers.length > 1
                  ? 'Choose more than one to have them cross-check each other.'
                  : ' '}
            {info.verifier && chosen.length > 0 ? ` Findings are checked by a verifier (${info.verifier}) before posting.` : ''}
          </p>
        </fieldset>

        <div className="flex items-start gap-3">
          <Switch on={deep} onClick={() => setDeep((d) => !d)} label="Deep review" />
          <div className="grid gap-0.5">
            <span className="text-[13px] font-medium text-ink">Deep review</span>
            <span className="text-xs text-ink-3">The agents also search the rest of the repository, its recent history and known-vulnerable dependencies. Slower and costs more.</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onboarding ? (
            <>
              <Button type="submit" disabled={blocked} size="lg">
                {busy === 'preview' ? <Spinner /> : null}
                {busy === 'preview' ? 'Reviewing…' : 'Preview the review'}
              </Button>
              <Button type="button" variant="ghost" size="lg" disabled={blocked} onClick={() => run(true)}>
                {busy === 'post' ? 'Posting…' : 'Review and post'}
              </Button>
            </>
          ) : (
            <>
              <Button type="submit" disabled={blocked} size="lg">
                {busy === 'post' ? <Spinner /> : null}
                {busy === 'post' ? 'Reviewing…' : 'Review and post'}
              </Button>
              <Button type="button" variant="ghost" size="lg" disabled={blocked} onClick={() => run(false)}>
                {busy === 'preview' ? 'Reviewing…' : 'Preview only'}
              </Button>
            </>
          )}
          <p className="text-xs text-ink-3">{busy ? (progress ?? (info.background ? 'Queuing…' : 'This usually takes a few minutes.')) : onboarding ? 'Preview writes nothing to the pull request.' : 'Review and post puts the comments on the pull request.'}</p>
        </div>
      </form>

      {progress && !busy && <Notice>{progress}</Notice>}

      {error && <Notice tone="bad">{error}</Notice>}
      {result && <ReviewResult result={result} />}
    </div>
  );
}
