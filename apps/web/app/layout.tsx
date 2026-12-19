import type { Metadata, Viewport } from 'next';
import { Fraunces, Inter } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';
import { SiteHeader } from '@/components/site-header';

const fraunces = Fraunces({ subsets: ['latin'], variable: '--font-fraunces', display: 'swap' });
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Safar — AI flight booking (sandbox)',
  description: 'Search, compare and book flights with an assistant. Sandbox test mode: fictitious airlines, simulated payments, no real tickets.',
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#f7f4ee' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body className="flex min-h-screen flex-col">
        <a href="#main" className="sr-only z-50 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-paper focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:inline-flex focus:min-h-11 focus:items-center">Skip to main content</a>
        <Providers>
          <div className="z-40 md:sticky md:top-0">
            <div role="note" data-testid="test-mode-banner" className="bg-warn-soft px-4 py-1.5 text-center text-xs font-semibold text-warn">
              TEST MODE · <span className="hidden sm:inline">Sandbox flights and simulated payments only. </span>No real tickets are issued and no money is taken.
            </div>
            <SiteHeader />
          </div>
          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 outline-none sm:px-6 sm:pt-8">{children}</main>
          <footer className="border-t border-line px-4 py-8 text-center text-xs text-muted">
            Sandbox build · Fictitious airlines, test data and simulated payments only · <a className="underline underline-offset-2" href="/support">Help and support</a>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
