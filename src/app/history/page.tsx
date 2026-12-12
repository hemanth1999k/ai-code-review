import type { Metadata } from 'next';
import Link from 'next/link';

import { Notice, Pill } from '@/components/ui';
import { dbConfigured } from '@/lib/db';
import { historyStats, listReviews } from '@/lib/db/history';
import { requireSession } from '@/lib/session';

export const metadata: Metadata = { title: 'History · AI Code Review' };
export const dynamic = 'force-dynamic';

const tone = (s: string) => (s === 'posted' || s === 'previewed' ? 'good' : s === 'failed' ? 'bad' : s === 'queued' || s === 'running' ? 'accent' : 'warn');
const money = (n: number | null) => (n === null ? '—' : `$${n.toFixed(n < 0.1 ? 3 : 2)}`);

/** Every review this deployment ran: what it cost, and what came of its findings. */
export default async function HistoryPage() {
  await requireSession();
  if (!dbConfigured()) {
    return (
      <section className="pt-14 pb-20 max-w-[640px] grid gap-4">
        <h1 className="text-[clamp(32px,4.5vw,48px)] leading-[1.04] tracking-[-0.035em] text-ink">History</h1>
        <Notice>History needs a database. Set DATABASE_URL to any Postgres and the reviews, findings and the team&apos;s memory are kept from then on.</Notice>
      </section>
    );
  }
  const [rows, stats] = await Promise.all([listReviews(100), historyStats()]);
  const count = (list: { count: number }[] | undefined, pick: (x: never) => boolean) => (list ?? []).filter(pick as never).reduce((n, x) => n + x.count, 0);

  return (
    <>
      <section className="pt-14 pb-8">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">History</span>
        <h1 className="mt-3 text-[clamp(32px,4.5vw,48px)] leading-[1.04] tracking-[-0.035em] text-ink">What the team has reviewed.</h1>
      </section>

      {stats && (
        <section className="grid grid-cols-4 gap-3 max-md:grid-cols-2 pb-8">
          {[
            { k: 'Reviews', v: String(stats.reviews) },
            { k: 'Spent', v: money(stats.costUsd) },
            { k: 'Findings confirmed by the verifier', v: String(count(stats.byVerdict, (x: { verdict: string | null }) => x.verdict === 'confirmed')) },
            { k: 'Refuted before posting', v: String(count(stats.byVerdict, (x: { verdict: string | null }) => x.verdict === 'refuted')) },
          ].map((t) => (
            <div key={t.k} className="bg-surface border border-line rounded-[14px] px-5 py-4 min-w-0">
              <p className="text-xs text-ink-3">{t.k}</p>
              <p className="mt-1 text-[20px] font-medium text-ink">{t.v}</p>
            </div>
          ))}
        </section>
      )}

      <section className="pb-20">
        {rows.length === 0 ? (
          <p className="text-sm text-ink-2">No reviews yet.</p>
        ) : (
          <div className="border border-line rounded-[14px] overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-left text-ink-3 bg-surface-2">
                <tr>
                  <th className="px-4 py-2 font-normal">When</th>
                  <th className="px-4 py-2 font-normal">Pull request</th>
                  <th className="px-4 py-2 font-normal">Status</th>
                  <th className="px-4 py-2 font-normal">Models</th>
                  <th className="px-4 py-2 font-normal text-right">Cost</th>
                  <th className="px-4 py-2 font-normal">Asked by</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="px-4 py-2 text-ink-3 whitespace-nowrap">{new Date(r.createdAt).toISOString().slice(0, 16).replace('T', ' ')}</td>
                    <td className="px-4 py-2">
                      <Link href={`/history/${r.id}`} className="text-ink underline underline-offset-4">
                        {r.repo}#{r.pr}
                      </Link>
                      {r.title && <div className="text-ink-3 truncate max-w-[36ch]">{r.title}</div>}
                    </td>
                    <td className="px-4 py-2">
                      <Pill tone={tone(r.status)}>{r.status}</Pill>
                      {r.deep && <span className="ml-2 text-xs text-ink-3">deep</span>}
                    </td>
                    <td className="px-4 py-2 font-mono text-xs text-ink-2 max-w-[30ch] truncate">{r.models ?? '—'}</td>
                    <td className="px-4 py-2 font-mono text-xs text-right">{money(r.costUsd)}</td>
                    <td className="px-4 py-2 text-ink-2">{r.requestedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
