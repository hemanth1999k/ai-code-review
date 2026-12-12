import type { Metadata } from 'next';

import { Kbd } from '@/components/ui';
import { setupStatus } from '@/lib/setup/status';

export const metadata: Metadata = { title: 'Guide · AI Code Review' };
export const dynamic = 'force-dynamic';

/** For the team: how to ask for a review and what comes back. No secrets here, so no sign-in needed. */
export default function GuidePage() {
  const status = setupStatus();
  const cmd = status.command;
  const both = status.models.claude && status.models.gpt;

  const steps: [string, React.ReactNode][] = [
    ['Open a pull request', 'Any pull request in a repository the reviewer is switched on for.'],
    ['Comment the trigger', <>Type <Kbd>{cmd}</Kbd> on a line of its own and post it. A quoted command mid-sentence does nothing.</>],
    ['Wait about a minute', 'A short note appears first, then it is replaced by the review.'],
    ['Read the inline comments', 'Each one names the problem, the impact and a practical fix on the exact changed line. Worst first.'],
    ['Push fixes, comment again', 'The summary is updated in place and old findings are replaced. Anything a person replied to is kept.'],
  ];

  return (
    <>
      <section className="pt-14 pb-10 max-w-[720px]">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">Guide</span>
        <h1 className="mt-3 text-[clamp(32px,4.5vw,48px)] leading-[1.04] tracking-[-0.035em] text-ink">One comment in, one review out.</h1>
        <p className="mt-4 text-[17px] text-ink-2 leading-relaxed">How to ask the reviewer for help, what it sends back, and what it will never do.</p>
      </section>

      <section className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5 max-md:grid-cols-1 pb-10">
        <div className="bg-surface border border-line rounded-[14px] divide-y divide-line">
          {steps.map(([t, d], i) => (
            <div key={t} className="grid grid-cols-[32px_1fr] gap-4 px-6 py-4">
              <span className="w-[22px] h-[22px] rounded-full border border-line-strong grid place-items-center font-mono text-[11px] text-ink-2 mt-0.5">{i + 1}</span>
              <div>
                <p className="text-sm font-medium text-ink">{t}</p>
                <p className="text-[13.5px] text-ink-2 mt-0.5 leading-relaxed">{d}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-5 content-start">
          <div className="bg-surface border border-line rounded-[14px] p-6 grid gap-3">
            <p className="text-sm font-medium text-ink">The words</p>
            <div className="grid gap-2 text-[13.5px] text-ink-2">
              <div className="flex items-center justify-between gap-3">
                <Kbd>{cmd}</Kbd>
                <span>the default model</span>
              </div>
              {status.models.claude && (
                <div className="flex items-center justify-between gap-3">
                  <Kbd>{cmd} claude</Kbd>
                  <span>Claude only</span>
                </div>
              )}
              {status.models.gpt && (
                <div className="flex items-center justify-between gap-3">
                  <Kbd>{cmd} gpt</Kbd>
                  <span>ChatGPT only</span>
                </div>
              )}
              {status.models.gemini && (
                <div className="flex items-center justify-between gap-3">
                  <Kbd>{cmd} gemini</Kbd>
                  <span>Gemini only</span>
                </div>
              )}
              {status.models.compat && (
                <div className="flex items-center justify-between gap-3">
                  <Kbd>{cmd} compat</Kbd>
                  <span>the compatible endpoint</span>
                </div>
              )}
              {both && (
                <div className="flex items-center justify-between gap-3">
                  <Kbd>{cmd} both</Kbd>
                  <span>Claude and ChatGPT cross-checking</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                <Kbd>{cmd} all</Kbd>
                <span>every model with a key</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <Kbd>{cmd} deep</Kbd>
                <span>also search the repository, its history and dependencies</span>
              </div>
            </div>
          </div>
          <div className="bg-surface border border-line rounded-[14px] p-6 grid gap-3">
            <p className="text-sm font-medium text-ink">What you get</p>
            <ul className="grid gap-2 text-[13.5px] text-ink-2 list-disc pl-4">
              <li>A team of specialist agents (security, correctness, reliability, bloat), each looking only for its own kind of problem.</li>
              <li>A verifier that tries to disprove every serious finding before it is posted, and drops the ones it refutes.</li>
              <li>Up to a handful of inline comments on changed lines, each with problem, impact, fix, and for security an exploit path and CWE.</li>
              <li>One summary: the verdict, the review team, findings that fit no single line, suggested tests, skipped files, the commit reviewed, the models and the cost.</li>
              <li>Memory: reply “intentional” or “handled in middleware” under a finding and it is not raised again, on this or any later pull request.</li>
              <li>A note above 800 changed lines suggesting the pull request be split.</li>
            </ul>
          </div>
          <div className="bg-surface border border-line rounded-[14px] p-6 grid gap-3">
            <p className="text-sm font-medium text-ink">What it is not</p>
            <ul className="grid gap-2 text-[13.5px] text-ink-2 list-disc pl-4">
              <li>Not a gate. Nothing blocks a merge.</li>
              <li>Not a clean bill. “No findings” does not mean the change is defect-free.</li>
              <li>Not the whole repository, unless you add <Kbd>deep</Kbd>. It reads the diff plus the changed files. Secrets are redacted; lock, generated and binary files are skipped.</li>
              <li>Not for everyone. Only people with write access to the repository can trigger it, and each review is capped at ${status.limits.maxCostUsd}.</li>
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
