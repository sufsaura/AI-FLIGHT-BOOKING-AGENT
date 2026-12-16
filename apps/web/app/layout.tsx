import type { Metadata } from 'next';
import { Fraunces, Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';
import { SiteHeader } from '@/components/site-header';

const fraunces = Fraunces({ subsets: ['latin'], variable: '--font-fraunces', display: 'swap' });
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Safar — AI flight booking (sandbox)',
  description: 'Search, compare and book flights with an AI assistant. Sandbox test mode: no real bookings or payments.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body className="min-h-screen">
        <Providers>
          <div className="sticky top-0 z-40">
            <div role="note" data-testid="test-mode-banner" className="bg-warn-soft px-4 py-1.5 text-center text-xs font-semibold text-warn">
              TEST MODE · Sandbox flights and simulated payments only. No real tickets are issued and no money is taken.
            </div>
            <SiteHeader />
          </div>
          <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-8 sm:px-6">{children}</main>
          <footer className="border-t border-line py-8 text-center text-xs text-muted">
            Phase 1 sandbox build · Fictitious airlines and test data only · <a className="underline" href="/support">Support</a>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
