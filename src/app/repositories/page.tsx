import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { RepoSwitches } from '@/components/RepoSwitches';
import { Kbd } from '@/components/ui';
import { requireSession } from '@/lib/session';
import { setupStatus } from '@/lib/setup/status';

export const metadata: Metadata = { title: 'Repositories · AI Code Review' };
export const dynamic = 'force-dynamic';

/** Where an admin switches the reviewer on or off for a repository. */
export default async function RepositoriesPage() {
  const status = setupStatus();
  if (!status.steps.account) redirect('/setup');
  const session = await requireSession();
  if (session.role !== 'admin') notFound();

  return (
    <>
      <section className="pt-14 pb-8">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">Repositories</span>
        <h1 className="mt-3 text-[clamp(32px,4.5vw,48px)] leading-[1.04] tracking-[-0.035em] text-ink">Switch the reviewer on.</h1>
        <p className="mt-4 text-[17px] text-ink-2 leading-relaxed max-w-[60ch]">
          Switching a repository on installs this app’s webhook there. Anyone who can write to it can then ask for a review by commenting <Kbd>{status.command}</Kbd> on a pull request. Switching off removes the webhook.
        </p>
      </section>
      <section className="pb-20 max-w-[720px] grid gap-4">
        <RepoSwitches />
        <p className="text-[13px] text-ink-3">
          The list itself lives in{' '}
          <Link href="/setup" className="underline underline-offset-4 hover:text-ink">
            Settings
          </Link>
          .
        </p>
      </section>
    </>
  );
}
