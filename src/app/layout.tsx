import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import Link from 'next/link';

import { ThemeButton } from '@/components/ThemeButton';
import { getSession } from '@/lib/session';
import { setupStatus } from '@/lib/setup/status';

import './globals.css';

const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'AI Code Review',
  description: 'On-demand AI code review for Bitbucket and GitHub pull requests.',
  robots: { index: false, follow: false },
};

const link = 'text-ink-2 hover:text-ink transition-colors';

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await getSession();
  const status = setupStatus();

  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh flex flex-col">
        <header className="sticky top-0 z-50 border-b border-line bg-bg/80 backdrop-blur-xl backdrop-saturate-150">
          <div className="mx-auto w-[min(1120px,calc(100%-48px))] max-sm:w-[calc(100%-32px)] h-14 flex items-center justify-between gap-6">
            <Link href="/" className="flex items-center gap-2.5 font-medium tracking-[-0.01em] text-ink">
              <span className="w-[22px] h-[22px] rounded-[7px] bg-ink text-bg grid place-items-center font-mono text-[13px]">/</span>
              AI Code Review
            </Link>
            <nav className="flex items-center gap-5 text-sm max-sm:gap-3">
              {session && status.complete && (
                <Link href="/" className={link}>
                  Review
                </Link>
              )}
              {session && status.complete && (
                <Link href="/history" className={`${link} max-sm:hidden`}>
                  History
                </Link>
              )}
              {session?.role === 'admin' && status.complete && (
                <Link href="/memory" className={`${link} max-sm:hidden`}>
                  Memory
                </Link>
              )}
              {session?.role === 'admin' && status.complete && (
                <Link href="/repositories" className={`${link} max-sm:hidden`}>
                  Repositories
                </Link>
              )}
              <Link href="/guide" className={link}>
                Guide
              </Link>
              {session?.role === 'admin' && (
                <Link href="/setup" className={`${link} max-sm:hidden`}>
                  Settings
                </Link>
              )}
              {session && (
                <form action="/api/logout" method="post">
                  <button type="submit" className={`${link} cursor-pointer`}>
                    Sign out
                  </button>
                </form>
              )}
              <ThemeButton />
            </nav>
          </div>
        </header>
        <main className="mx-auto w-[min(1120px,calc(100%-48px))] max-sm:w-[calc(100%-32px)] flex-1">{children}</main>
        <footer className="border-t border-line mt-24">
          <div className="mx-auto w-[min(1120px,calc(100%-48px))] max-sm:w-[calc(100%-32px)] py-8 flex flex-wrap items-center justify-between gap-4 text-[13px] text-ink-3">
            <span>AI Code Review · MIT licence</span>
            <span>
              {session ? (
                <>
                  Signed in as <span className="text-ink-2">{session.name}</span> · {session.role}
                </>
              ) : (
                'Not signed in'
              )}
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
}
