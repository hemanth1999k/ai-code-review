import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { MemoryManager } from '@/components/MemoryManager';
import { requireSession } from '@/lib/session';

export const metadata: Metadata = { title: 'Memory · AI Code Review' };
export const dynamic = 'force-dynamic';

/** What the reviewers know about each repository, and what the team has told them not to raise. */
export default async function MemoryPage() {
  const session = await requireSession();
  if (session.role !== 'admin') notFound();
  return (
    <>
      <section className="pt-14 pb-8">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">Memory</span>
        <h1 className="mt-3 text-[clamp(32px,4.5vw,48px)] leading-[1.04] tracking-[-0.035em] text-ink">Teach the reviewers.</h1>
        <p className="mt-4 text-[17px] text-ink-2 leading-relaxed max-w-[64ch]">
          Notes here are given to every reviewer of that repository: conventions, helpers that are safe to trust, rules. When people dismiss the same kind of finding on three pull requests, a rule is proposed below for you to approve. Dismissals are learned from replies such as “intentional” or “handled in middleware”.
        </p>
      </section>
      <section className="pb-20">
        <MemoryManager />
      </section>
    </>
  );
}
