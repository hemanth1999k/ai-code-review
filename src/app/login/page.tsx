import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { LoginForm } from '@/components/LoginForm';
import { signInEnabled } from '@/lib/auth';
import { getSession } from '@/lib/session';
import { applySettings } from '@/lib/settings';

export const metadata: Metadata = { title: 'Sign in · AI Code Review' };
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  applySettings();
  if (!signInEnabled()) redirect('/setup');
  if (await getSession()) redirect('/');

  return (
    <section className="pt-20 pb-24 grid grid-cols-[minmax(0,420px)] justify-center">
      <div className="bg-surface border border-line rounded-[14px] p-8 max-sm:p-6 grid gap-6">
        <div>
          <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">Sign in</span>
          <h1 className="mt-2 text-3xl tracking-[-0.03em] text-ink">Welcome back.</h1>
          <p className="mt-2 text-sm text-ink-2">Use the admin or reviewer password your team shares.</p>
        </div>
        <LoginForm />
      </div>
    </section>
  );
}
