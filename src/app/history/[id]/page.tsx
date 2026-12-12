import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Pill } from '@/components/ui';
import { getReviewRecord } from '@/lib/db/history';
import { requireSession } from '@/lib/session';

export const metadata: Metadata = { title: 'Review · AI Code Review' };
export const dynamic = 'force-dynamic';

const verdictTone = (v: string | null) => (v === 'confirmed' ? 'good' : v === 'refuted' ? 'bad' : v === 'uncertain' ? 'warn' : 'neutral');

/** One review: its summary as posted, and every finding with what the verifier said. Model text is shown as plain text. */
export default async function ReviewRecordPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const rec = await getReviewRecord(id);
  if (!rec) notFound();
  const { review, findings } = rec;

  return (
    <>
      <section className="pt-14 pb-6">
        <Link href="/history" className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3 hover:text-ink">
          ← History
        </Link>
        <h1 className="mt-3 text-[clamp(26px,3.5vw,38px)] leading-[1.1] tracking-[-0.03em] text-ink">
          {review.repo}#{review.pr}
        </h1>
        {review.title && <p className="mt-2 text-ink-2">{review.title}</p>}
        <p className="mt-2 text-[13px] text-ink-3">
          <Pill tone={review.status === 'failed' ? 'bad' : 'good'}>{review.status}</Pill> · {review.models ?? 'no model'} · asked by {review.requestedBy}
          {review.url && (
            <>
              {' · '}
              <a href={review.url} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                open the pull request
              </a>
            </>
          )}
        </p>
        {review.error && <p className="mt-3 text-sm text-critical">{review.error}</p>}
      </section>

      <section className="pb-8 grid gap-3">
        <h2 className="text-sm font-medium text-ink">Findings ({findings.length})</h2>
        {findings.length === 0 && <p className="text-sm text-ink-2">None.</p>}
        {findings.map((f) => (
          <div key={f.id} className="border border-line rounded-xl bg-bg px-4 py-3 grid gap-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <Pill tone={f.severity === 'critical' || f.severity === 'high' ? 'bad' : f.severity === 'medium' ? 'warn' : 'neutral'}>{f.severity}</Pill>
              <span className="text-ink-2">{f.category}</span>
              {f.cwe && <span className="font-mono text-xs text-ink-3">{f.cwe}</span>}
              {f.verdict && <Pill tone={verdictTone(f.verdict)}>{f.verdict}</Pill>}
              <span className="text-ink-3">{f.status}</span>
              <span className="font-mono text-xs text-ink-3 break-all">
                {f.file}
                {f.line !== null ? `:${f.line}` : ''}
              </span>
            </div>
            <p className="text-[14px] text-ink font-medium">{f.title}</p>
            <p className="text-[13px] text-ink-2">{f.problem}</p>
            <p className="text-[13px] text-ink-2">
              <span className="text-ink">Fix:</span> {f.fix}
            </p>
            {f.verdictReason && <p className="text-[12px] text-ink-3">Verifier: {f.verdictReason}</p>}
            {f.foundBy && <p className="text-[12px] text-ink-3">Found by {f.foundBy}</p>}
          </div>
        ))}
      </section>

      {review.summary && (
        <section className="pb-20 grid gap-3">
          <h2 className="text-sm font-medium text-ink">Summary as posted</h2>
          <pre className="review-text border border-line rounded-xl bg-bg px-4 py-3 text-[13px] leading-relaxed font-sans text-ink whitespace-pre-wrap">{review.summary}</pre>
        </section>
      )}
    </>
  );
}
