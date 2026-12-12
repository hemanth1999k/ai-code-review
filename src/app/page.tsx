import Link from 'next/link';
import { redirect } from 'next/navigation';

import { ReviewForm } from '@/components/ReviewForm';
import { Dot, Kbd } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { setupStatus } from '@/lib/setup/status';

export const dynamic = 'force-dynamic';

/** Paste a pull request link and get a review, posted or as a preview. */
export default async function ReviewPage() {
  const status = setupStatus();
  if (!status.steps.account) redirect('/setup');
  const session = await requireSession();
  if (!status.complete) {
    if (session.role === 'admin') redirect('/setup');
    return (
      <section className="pt-20 pb-24 max-w-[560px]">
        <h1 className="text-3xl text-ink">Setup is not finished.</h1>
        <p className="mt-4 text-[15px] text-ink-2 leading-relaxed">An admin still has to connect a code host, list the repositories and add a model key. Ask them to open Settings, then come back.</p>
      </section>
    );
  }

  const hosts = [status.hosts.github && 'GitHub', status.hosts.bitbucket && 'Bitbucket'].filter(Boolean).join(' · ');
  const models = [status.models.claude && 'Claude', status.models.gpt && 'ChatGPT', status.models.gemini && 'Gemini', status.models.compat && 'Compatible'].filter(Boolean).join(' · ');
  const tiles: { k: string; v: string; tone: 'good' | 'warn' | 'neutral' }[] = [
    { k: 'Code host', v: hosts, tone: 'good' },
    { k: 'Repositories', v: `${status.repos.length} listed`, tone: 'good' },
    { k: 'Models', v: models, tone: 'good' },
    { k: 'Comment trigger', v: status.webhookReady ? `${status.command} · live` : `${status.command} · web page only`, tone: status.webhookReady ? 'good' : 'warn' },
  ];

  return (
    <>
      <section className="pt-14 pb-8">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">Review</span>
        <h1 className="mt-3 text-[clamp(32px,4.5vw,48px)] leading-[1.04] tracking-[-0.035em] text-ink">Review a pull request.</h1>
        <p className="mt-4 text-[17px] text-ink-2 leading-relaxed max-w-[60ch]">
          Paste a Bitbucket or GitHub pull request link. The reviewer reads the changes, looks for real defects, and leaves its comments on the pull request. Or comment <Kbd>{status.command}</Kbd> on the pull request itself.
        </p>
      </section>

      <section className="grid grid-cols-4 gap-3 max-md:grid-cols-2 max-sm:grid-cols-1 pb-8">
        {tiles.map((t) => (
          <div key={t.k} className="bg-surface border border-line rounded-[14px] px-5 py-4 min-w-0">
            <p className="text-xs text-ink-3">{t.k}</p>
            <p className="mt-1 text-[15px] font-medium text-ink flex items-center gap-2 truncate">
              <Dot tone={t.tone} />
              {t.v}
            </p>
          </div>
        ))}
      </section>

      <section className="pb-20">
        <div className="bg-surface border border-line rounded-[14px] p-6 max-sm:p-4">
          <ReviewForm />
        </div>
        <p className="mt-6 text-[13px] text-ink-3">
          Repositories that may be reviewed:{' '}
          {status.repos.map((r, i) => (
            <span key={`${r.host}:${r.owner}/${r.repo}`} className="font-mono text-ink-2">
              {i > 0 && ', '}
              {r.owner}/{r.repo}
            </span>
          ))}
          .{' '}
          {session.role === 'admin' && (
            <Link href="/setup" className="underline underline-offset-4 hover:text-ink">
              Change in Settings
            </Link>
          )}
        </p>
      </section>
    </>
  );
}
