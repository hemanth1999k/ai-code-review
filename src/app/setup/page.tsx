import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { SetupWizard } from '@/components/setup/SetupWizard';
import { setupAccess } from '@/lib/setup/access';
import { setupStatus } from '@/lib/setup/status';

export const metadata: Metadata = { title: 'Setup · AI Code Review' };
export const dynamic = 'force-dynamic';

/**
 * The guided setup. Open on the first run, until an admin password exists;
 * admins only after that. Reviewers get the same page a stranger would.
 */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const { step } = await searchParams;
  const access = await setupAccess();
  if (!access.ok) {
    if (access.status === 401) redirect('/login');
    notFound();
  }
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? '';
  const proto = h.get('x-forwarded-proto') ?? 'http';
  const hostname = host.split(':')[0];
  const onLocalhost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  const suggestedOrigin = proto === 'https' && host && !onLocalhost ? `https://${host}` : null;

  return <SetupWizard initial={setupStatus()} firstRun={access.firstRun} suggestedOrigin={suggestedOrigin} onLocalhost={onLocalhost} initialStep={step} />;
}
