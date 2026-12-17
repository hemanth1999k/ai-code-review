import { cn } from '@/lib/utils';

import { Markdown } from './Markdown';

export interface InlineOut {
  file: string;
  line: number;
  side: 'new' | 'old';
  severity: string;
  body: string;
}

export interface AgentOut {
  key: string;
  label: string;
  model: string;
  findings: number;
  costUsd: number | null;
  error?: string;
}

export interface ReviewOut {
  pullRequest: { title: string; url: string; author: string; head: string; sourceBranch: string; destinationBranch: string };
  summary: string;
  inline: InlineOut[];
  model: string;
  provider: string;
  costUsd: number | null;
  seconds: number;
  posted?: boolean;
  postedInline?: number;
  agents?: AgentOut[];
  verifier?: { model: string; confirmed: number; refuted: number; uncertain: number; merged?: number; error?: string };
  reviewId?: number | null;
}

const tone: Record<string, string> = { critical: 'bg-critical', high: 'bg-high', medium: 'bg-medium', low: 'bg-low' };

/**
 * A finished review, drawn the way it looks on the pull request: one summary
 * comment from the bot, then one card per inline finding. Model text is
 * rendered through a markdown renderer built from React elements, never as HTML.
 */
export function ReviewResult({ result }: { result: ReviewOut }) {
  return (
    <div className="grid gap-4 rise" aria-live="polite">
      <div>
        <p className="font-mono text-xs text-ink-3 break-words">
          {result.pullRequest.sourceBranch} → {result.pullRequest.destinationBranch} · {result.model} · {result.seconds}s
          {result.costUsd !== null && ` · $${result.costUsd.toFixed(3)}`}
        </p>
        <h2 className="mt-1.5 text-2xl text-ink">{result.pullRequest.title}</h2>
        <p className="mt-2 text-sm text-ink-2">
          {result.posted
            ? `Posted to the pull request: one summary and ${result.postedInline ?? 0} inline comment${result.postedInline === 1 ? '' : 's'}.`
            : 'Preview only. Nothing was posted to the pull request.'}{' '}
          {result.pullRequest.url && (
            <a href={result.pullRequest.url} target="_blank" rel="noreferrer" className="underline underline-offset-4 text-ink">
              Open the pull request
            </a>
          )}
        </p>
      </div>

      <div className="grid grid-cols-[32px_1fr] gap-3">
        <div className="w-8 h-8 rounded-full bg-ink text-bg grid place-items-center font-mono text-xs">/</div>
        <div className="min-w-0 border border-line rounded-xl bg-bg">
          <div className="flex flex-wrap items-center gap-2 px-3.5 py-2 border-b border-line text-[13px] text-ink-2">
            <b className="font-medium text-ink">ai-review</b>
            <span className="text-[11px] px-1.5 rounded border border-line text-ink-3">bot</span>
            <span>summary comment</span>
          </div>
          <Markdown text={result.summary} className="px-3.5 py-3 text-sm text-ink" />
        </div>
      </div>

      {result.agents && result.agents.length > 0 && (
        <div className="grid gap-2">
          <h3 className="text-sm font-medium text-ink">Review team</h3>
          <div className="grid gap-1.5">
            {result.agents.map((a) => (
              <div key={a.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2 border border-line rounded-lg px-3 py-2 bg-bg">
                <span className="text-ink font-medium">{a.label}</span>
                <span className="font-mono text-xs text-ink-3">{a.model}</span>
                <span>{a.error ? `did not finish: ${a.error}` : `${a.findings} finding${a.findings === 1 ? '' : 's'}`}</span>
                {a.costUsd !== null && <span className="font-mono text-xs text-ink-3">${a.costUsd.toFixed(3)}</span>}
              </div>
            ))}
            {result.verifier && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2 border border-line rounded-lg px-3 py-2 bg-bg">
                <span className="text-ink font-medium">Verifier</span>
                <span className="font-mono text-xs text-ink-3">{result.verifier.model}</span>
                <span>
                  {result.verifier.error
                    ? `did not finish: ${result.verifier.error}`
                    : `${result.verifier.confirmed} confirmed · ${result.verifier.refuted} refuted and dropped · ${result.verifier.uncertain} unsure${result.verifier.merged ? ` · ${result.verifier.merged} merged as repeats` : ""}`}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-3">
        <h3 className="text-sm font-medium text-ink">
          Inline comments <span className="text-ink-3 font-normal">({result.inline.length})</span>
        </h3>
        {result.inline.length === 0 && <p className="text-sm text-ink-2">None. Nothing was found to attach to a changed line.</p>}
        {result.inline.map((c, i) => (
          <div key={`${c.file}:${c.line}:${i}`} className="border border-line rounded-xl overflow-hidden bg-bg">
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-surface-2 border-b border-line font-mono text-xs text-ink-2">
              <span className="break-all">{c.file}</span>
              <span className="shrink-0 inline-flex items-center gap-2 text-ink-3">
                <span className={cn('w-[7px] h-[7px] rounded-full', tone[c.severity] ?? 'bg-low')} />
                line {c.line}
                {c.side === 'old' && ' (removed)'}
              </span>
            </div>
            <Markdown text={c.body} className="px-3.5 py-3 text-[13.5px] text-ink" />
          </div>
        ))}
      </div>
    </div>
  );
}
