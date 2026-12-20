'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from './providers';

const NAV = [
  { href: '/assistant', label: 'Assistant' },
  { href: '/search', label: 'Search flights' },
  { href: '/bookings', label: 'My bookings' },
  { href: '/support', label: 'Help' },
];

export function SiteHeader() {
  const { user, signOut } = useSession();
  const path = usePathname();
  const router = useRouter();
  const active = (href: string) => !!path?.startsWith(href) || (href === '/bookings' && !!path?.startsWith('/book/'));
  return (
    <header className="border-b border-line bg-paper/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-2.5 sm:px-6">
        <Link href="/" className="flex min-h-11 items-center font-display text-2xl font-semibold tracking-tight" aria-label="Safar home">
          Safar<span aria-hidden className="text-gold">.</span>
        </Link>
        <nav aria-label="Main" className="hidden gap-1 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined}
              className={`flex min-h-11 items-center rounded-full px-3.5 text-sm font-medium ${active(n.href) ? 'bg-ink text-paper' : 'text-ink-soft hover:bg-line/70 hover:text-ink'}`}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {user ? (
            <>
              <span className="hidden text-ink-soft sm:inline">{user.displayName ?? 'Signed in'}</span>
              <button className="btn-ghost !min-h-10 !py-1.5" onClick={async () => { await signOut(); router.push('/'); }}>Sign out</button>
            </>
          ) : (
            <Link className="btn-primary !min-h-10 !py-1.5" href={`/sign-in?next=${encodeURIComponent(path ?? '/')}`}>Sign in</Link>
          )}
        </div>
      </div>
      <nav aria-label="Main" className="grid grid-cols-4 gap-1 px-2 pb-2 md:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined}
            className={`flex min-h-11 items-center justify-center rounded-xl px-1 text-center text-xs font-semibold leading-tight ${active(n.href) ? 'bg-ink text-paper' : 'bg-card text-ink-soft'}`}>
            {n.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
